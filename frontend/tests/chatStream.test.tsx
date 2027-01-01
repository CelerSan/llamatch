import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendMessage } from "../src/api/chat.ts";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { createSseParser, type SseEvent } from "../src/api/sse.ts";
import Composer from "../src/chat/Composer.tsx";
import { titleFrom } from "../src/chat/liveMessages.ts";
import { renderAppAt } from "./render.tsx";
import { CLIENT, PERSONAL, server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";

afterEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

function sse(event: string, data: object) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** A response whose events are sent one by one; `gate` holds the stream until released.
 * `cancelled` turns true when the client closes the connection (Stop). */
function streamedResponse(parts: (string | Promise<void>)[]) {
  const state = { cancelled: false };
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const part of parts) {
        if (state.cancelled) return;
        if (typeof part === "string") controller.enqueue(encoder.encode(part));
        else await part;
      }
      if (!state.cancelled) controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const response = new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
  return { response, state };
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

function message(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: null,
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [],
    attachments: [],
    ...fields,
  };
}

/** A small backend: conversation 7, whose saved messages are `saved` (changed by tests). */
function conversationBackend(saved: Message[] = []) {
  const state = { saved, posted: [] as unknown[] };
  server.use(
    http.get("*/api/conversations", () =>
      HttpResponse.json([{ id: 7, title: "Essai", created_at: NOW, updated_at: NOW }]),
    ),
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Essai",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: null,
        last_model: null,
        messages: state.saved,
      } satisfies Conversation),
    ),
  );
  return state;
}

const START = [
  sse("user_message", { id: 10, parent_id: null }),
  sse("assistant_start", { id: 11, parent_id: 10, provider_id: 3, model: "fake-echo" }),
];

describe("SSE parser", () => {
  it("gives the same events wherever the text is cut", () => {
    const text = sse("content_delta", { text: "Écho :" }) + ": keep-alive\n\n" + sse("assistant_end", { id: 1 });
    const expected: SseEvent[] = [
      { event: "content_delta", data: '{"text":"Écho :"}' },
      { event: "assistant_end", data: '{"id":1}' },
    ];
    for (let i = 0; i <= text.length; i++) {
      for (const j of [i, Math.min(text.length, i + 7)]) {
        const events: SseEvent[] = [];
        const parser = createSseParser((e) => events.push(e));
        parser.push(text.slice(0, i));
        parser.push(text.slice(i, j));
        parser.push(text.slice(j));
        parser.flush();
        expect(events, `cut at ${i}/${j}`).toEqual(expected);
      }
    }
  });

  it("accepts Windows line ends and a last event without blank line", () => {
    const events: SseEvent[] = [];
    const parser = createSseParser((e) => events.push(e));
    parser.push("event: a\r\ndata: 1\r\n\r\nevent: b\ndata: 2");
    parser.flush();
    expect(events).toEqual([
      { event: "a", data: "1" },
      { event: "b", data: "2" },
    ]);
  });
});

describe("sending and streaming", () => {
  it("the answer appears little by little, then the saved version is shown", async () => {
    const user = userEvent.setup();
    const backend = conversationBackend();
    const middle = gate();
    let body: unknown = null;
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        body = await request.json();
        backend.saved = [
          message({ id: 10, role: "user", content: "bonjour" }),
          message({ id: 11, role: "assistant", content: "Écho : bonjour", parent_id: 10, model: "fake-echo" }),
        ];
        return streamedResponse([
          ...START,
          sse("content_delta", { text: "Écho :" }),
          middle.promise,
          sse("content_delta", { text: " bonjour" }),
          sse("assistant_end", { id: 11, status: "complete", metadata: { completion_tokens: 3 } }),
        ]).response;
      }),
    );
    renderAppAt("/c/7");
    const field = await screen.findByRole("textbox", { name: "Message" });
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(field, "bonjour{Enter}");

    expect(await screen.findByText("Écho :")).toBeInTheDocument(); // first piece only
    expect(screen.getByText("bonjour", { selector: "[data-role=user]" })).toBeInTheDocument();
    expect(screen.getByText("Réponse en cours…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Arrêter la réponse" })).toBeInTheDocument();
    expect(field).toHaveValue("");
    expect(body).toEqual({ content: "bonjour", provider_id: 3, model: "fake-echo", client: CLIENT, checks: true });

    middle.open();
    expect(await screen.findByText("Écho : bonjour")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Réponse en cours…")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeInTheDocument();
    // Exactly one question and one answer: the live copy gave way to the saved one.
    expect(screen.getAllByText("bonjour", { selector: "[data-role=user]" })).toHaveLength(1);
    expect(screen.getAllByRole("article", { name: "Réponse de l'assistant" })).toHaveLength(1);
  });

  it("shows the reasoning while it is written", async () => {
    const user = userEvent.setup();
    conversationBackend();
    const hold = gate();
    server.use(
      http.post("*/api/conversations/7/messages", () =>
        streamedResponse([...START, sse("reasoning_delta", { text: "Je réfléchis…" }), hold.promise]).response,
      ),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "2+2 ?{Enter}");
    expect(await screen.findByText("Je réfléchis…")).toBeInTheDocument();
    // Open while the model thinks, with a live counter.
    const block = screen.getByRole("button", { name: /^Réflexion en cours… \d+ s$/ });
    expect(block).toHaveAttribute("aria-expanded", "true");
    hold.open();
  });

  it("Stop closes the connection and the answer is marked interrupted", async () => {
    const user = userEvent.setup();
    const backend = conversationBackend();
    const never = new Promise<void>(() => {});
    let connection = { cancelled: false };
    let requestSignal: AbortSignal | null = null;
    server.use(
      http.post("*/api/conversations/7/messages", ({ request }) => {
        requestSignal = request.signal;
        // What the backend saves when the browser goes away.
        backend.saved = [
          message({ id: 10, role: "user", content: "raconte" }),
          message({
            id: 11,
            role: "assistant",
            content: "morceau 1 morceau 2 ",
            parent_id: 10,
            model: "fake-slow",
            status: "interrupted",
          }),
        ];
        const { response, state } = streamedResponse([
          ...START,
          sse("content_delta", { text: "morceau 1 " }),
          sse("content_delta", { text: "morceau 2 " }),
          never,
        ]);
        connection = state;
        return response;
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "raconte{Enter}");
    await screen.findByText(/morceau 2/);

    await user.click(screen.getByRole("button", { name: "Arrêter la réponse" }));
    await waitFor(() => expect(connection.cancelled || requestSignal?.aborted).toBe(true));
    expect(await screen.findByText("Réponse interrompue")).toBeInTheDocument();
    expect(screen.getByText(/morceau 1 morceau 2/)).toBeInTheDocument();
    expect(screen.queryByText("Réponse en cours…")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeInTheDocument();
  });

  it("an error of the model is shown in a red bubble", async () => {
    const user = userEvent.setup();
    const backend = conversationBackend();
    server.use(
      http.post("*/api/conversations/7/messages", () => {
        const failure = "Le serveur du modèle a rencontré une erreur (code 500).";
        backend.saved = [
          message({ id: 10, role: "user", content: "#erreur500" }),
          message({ id: 11, role: "assistant", content: "", parent_id: 10, status: "error", metadata: { error: failure } }),
        ];
        return streamedResponse([
          ...START,
          sse("error", { kind: "server", message: failure }),
          sse("assistant_end", { id: 11, status: "error", metadata: { error: failure } }),
        ]).response;
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "#erreur500{Enter}");
    expect(
      await screen.findByText("La réponse a échoué : Le serveur du modèle a rencontré une erreur (code 500)."),
    ).toBeInTheDocument();
  });

  it("a refused message (no access to the model) is shown in a red bubble too", async () => {
    const user = userEvent.setup();
    conversationBackend();
    server.use(
      http.post("*/api/conversations/7/messages", () =>
        HttpResponse.json({ detail: "Tu n'as pas accès à ce modèle." }, { status: 403 }),
      ),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "coucou{Enter}");
    expect(await screen.findByText("La réponse a échoué : Tu n'as pas accès à ce modèle.")).toBeInTheDocument();
    expect(screen.getByText("coucou", { selector: "[data-role=user]" })).toBeInTheDocument();
  });

  it("the model chosen in the picker is sent, and remembered for next time", async () => {
    const user = userEvent.setup();
    conversationBackend();
    let body: unknown = null;
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        body = await request.json();
        return streamedResponse([...START, sse("assistant_end", { id: 11, status: "complete", metadata: {} })]).response;
      }),
    );
    const { unmount } = renderAppAt("/c/7");
    await user.click(await screen.findByRole("button", { name: /^Modèle : fake-echo/ }));
    await user.keyboard("qwen{Enter}");
    expect(screen.getByRole("button", { name: "Modèle : Qwen3.6-35B-A3B (Qwen 35B)" })).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "salut{Enter}");
    await waitFor(() => expect(body).toEqual({ content: "salut", provider_id: 2, model: "Qwen3.6-35B-A3B", client: CLIENT, checks: true }));
    unmount();

    renderAppAt("/c/7");
    expect(
      await screen.findByRole("button", { name: "Modèle : Qwen3.6-35B-A3B (Qwen 35B)" }),
    ).toBeInTheDocument();
  });

  it("without any model, a card takes the place of the input and says what to do", async () => {
    conversationBackend();
    server.use(
      http.get("*/api/models", () => HttpResponse.json([])),
      http.get("*/api/admin/providers", () => HttpResponse.json([])),
    );
    renderAppAt("/c/7");
    expect(await screen.findByText("Aucun modèle disponible")).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Ajoute un fournisseur pour commencer" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
  });
});

describe("new conversation", () => {
  it("is created with the first message, then the answer is shown in it", async () => {
    const user = userEvent.setup();
    let created: unknown = null;
    let posted = false;
    server.use(
      http.post("*/api/conversations", async ({ request }) => {
        created = await request.json();
        return HttpResponse.json({ id: "42", title: "bonjour", created_at: NOW, updated_at: NOW }, { status: 201 });
      }),
      http.get("*/api/conversations/42", () =>
        HttpResponse.json({ id: "42", title: "bonjour", created_at: NOW, updated_at: NOW, current_leaf_id: null, messages: [] }),
      ),
      http.post("*/api/conversations/42/messages", () => {
        posted = true;
        return streamedResponse([
          sse("user_message", { id: 1, parent_id: null }),
          sse("assistant_start", { id: 2, parent_id: 1, provider_id: 3, model: "fake-echo" }),
          sse("content_delta", { text: "Écho : bonjour" }),
          new Promise<void>(() => {}),
        ]).response;
      }),
    );
    renderAppAt("/");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "bonjour{Enter}");

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/c/42"));
    expect(created).toEqual({ title: "bonjour", auto_title: true, workspace_id: PERSONAL.id }); // step 26: titled by the model
    expect(await screen.findByText("Écho : bonjour")).toBeInTheDocument();
    expect(posted).toBe(true);
  });

  it("titles come from the start of the first message", () => {
    expect(titleFrom("  Bonjour   toi\nsuite")).toBe("Bonjour toi");
    expect(titleFrom("x".repeat(80))).toBe(`${"x".repeat(59)}…`);
  });
});

describe("Composer during an answer", () => {
  it("shows Stop instead of Send, and Enter does not send", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onStop = vi.fn();
    render(<Composer onSend={onSend} streaming onStop={onStop} />);
    expect(screen.queryByRole("button", { name: "Envoyer" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "suite{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Arrêter la réponse" }));
    expect(onStop).toHaveBeenCalledOnce();
  });
});

describe("sendMessage", () => {
  it("rejects with the server's message when refused", async () => {
    server.use(
      http.post("*/api/conversations/1/messages", () =>
        HttpResponse.json({ detail: "Fournisseur introuvable ou désactivé." }, { status: 422 }),
      ),
    );
    await expect(
      sendMessage("1", { content: "x", provider_id: 1, model: "m" }, () => {}),
    ).rejects.toThrow("Fournisseur introuvable ou désactivé.");
  });
});
