import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import EditBox from "../src/chat/EditBox.tsx";
import { renderAppAt } from "./render.tsx";
import { CLIENT, server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";

function sse(event: string, data: object) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

function streamed(parts: (string | Promise<void>)[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const part of parts) {
        if (typeof part === "string") controller.enqueue(encoder.encode(part));
        else await part;
      }
      controller.close();
    },
  });
  return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
}

function msg(
  id: number,
  role: "user" | "assistant",
  content: string,
  parent_id: number | null,
  siblings: number[] = [id],
): Message {
  return {
    id,
    role,
    content,
    parent_id,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-echo",
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_ids: siblings,
    attachments: [],
    sibling_count: siblings.length,
    sibling_position: siblings.indexOf(id) + 1,
  };
}

/** un / deux / trois, as saved by the backend (ids 1…6). */
const ORIGINAL = [
  msg(1, "user", "un", null),
  msg(2, "assistant", "Écho : un", 1),
  msg(3, "user", "deux", 2),
  msg(4, "assistant", "Écho : deux", 3),
  msg(5, "user", "trois", 4),
  msg(6, "assistant", "Écho : trois", 5),
];
const EDITED = [
  msg(1, "user", "un", null),
  msg(2, "assistant", "Écho : un", 1),
  msg(7, "user", "DEUX", 2, [3, 7]),
  msg(8, "assistant", "Écho : DEUX", 7),
];

function backend(initial: Message[]) {
  const state = { messages: initial, posted: [] as unknown[], patched: [] as unknown[] };
  const conversation = () =>
    ({
      id: "7",
      title: "Compter",
      created_at: NOW,
      updated_at: NOW,
      current_leaf_id: null,
      last_provider_id: 3,
      last_model: "fake-echo",
      messages: state.messages,
    }) satisfies Conversation;
  server.use(
    http.get("*/api/conversations/7", () => HttpResponse.json(conversation())),
    http.patch("*/api/conversations/7", async ({ request }) => {
      const body = (await request.json()) as { current_leaf_id: number };
      state.patched.push(body);
      state.messages =
        body.current_leaf_id === 3
          ? ORIGINAL.map((m) => (m.id === 3 ? msg(3, "user", "deux", 2, [3, 7]) : m))
          : EDITED;
      return HttpResponse.json(conversation());
    }),
  );
  return state;
}

describe("editing a sent message", () => {
  it("creates a new branch from that message; the next ones leave the screen", async () => {
    const user = userEvent.setup();
    const state = backend(ORIGINAL);
    const done = gate();
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        state.posted.push(await request.json());
        state.messages = EDITED;
        return streamed([
          sse("user_message", { id: 7, parent_id: 2 }),
          sse("assistant_start", { id: 8, parent_id: 7, provider_id: 3, model: "fake-echo" }),
          sse("content_delta", { text: "Écho : DEUX" }),
          done.promise,
          sse("assistant_end", { id: 8, status: "complete", metadata: {} }),
        ]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByText("trois");
    await screen.findByRole("button", { name: /^Modèle : / });
    const deux = screen.getByText("deux").closest("[data-role=user-message]") as HTMLElement;

    // Escape cancels the editor.
    await user.click(within(deux).getByRole("button", { name: "Modifier" }));
    const editor = screen.getByRole("textbox", { name: "Modifier le message" });
    expect(editor).toHaveValue("deux");
    expect(editor).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Modifier le message" })).not.toBeInTheDocument();
    expect(screen.getByText("deux")).toBeInTheDocument();

    // Edit and send with Enter.
    await user.click(within(deux).getByRole("button", { name: "Modifier" }));
    await user.clear(screen.getByRole("textbox", { name: "Modifier le message" }));
    await user.keyboard("DEUX{Enter}");

    expect(await screen.findByText("Écho : DEUX")).toBeInTheDocument();
    expect(state.posted).toEqual([
      { content: "DEUX", provider_id: 3, model: "fake-echo", parent_id: 2, client: CLIENT, checks: true },
    ]);
    expect(screen.queryByText("trois")).not.toBeInTheDocument();
    expect(screen.queryByText("deux")).not.toBeInTheDocument();
    const edited = screen.getByText("DEUX").closest("[data-role=user-message]") as HTMLElement;
    expect(within(edited).getByText("Version 2/2")).toBeInTheDocument();

    done.open();
    await waitFor(() => expect(screen.getByRole("button", { name: "Envoyer" })).toBeInTheDocument());
    expect(screen.getAllByText("DEUX", { selector: "[data-role=user]" })).toHaveLength(1);
  });

  it("the arrows under the question go back to the old branch, whole", async () => {
    const user = userEvent.setup();
    const state = backend(EDITED);
    renderAppAt("/c/7");
    const edited = (await screen.findByText("DEUX")).closest("[data-role=user-message]") as HTMLElement;
    expect(within(edited).getByText("Version 2/2")).toBeInTheDocument();
    await user.click(within(edited).getByRole("button", { name: "Version précédente" }));

    expect(await screen.findByText("trois")).toBeInTheDocument();
    expect(screen.getByText("deux")).toBeInTheDocument();
    expect(screen.getByText("Écho : trois")).toBeInTheDocument();
    expect(screen.queryByText("DEUX")).not.toBeInTheDocument();
    expect(state.patched).toEqual([{ current_leaf_id: 3 }]);
    const old = screen.getByText("deux").closest("[data-role=user-message]") as HTMLElement;
    expect(within(old).getByText("Version 1/2")).toBeInTheDocument();
  });

  it("editing the first message starts a new first message", async () => {
    const user = userEvent.setup();
    const state = backend(ORIGINAL);
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        state.posted.push(await request.json());
        return streamed([sse("user_message", { id: 9, parent_id: null })]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    const un = (await screen.findByText("un")).closest("[data-role=user-message]") as HTMLElement;
    await user.click(within(un).getByRole("button", { name: "Modifier" }));
    await user.clear(screen.getByRole("textbox", { name: "Modifier le message" }));
    await user.keyboard("UN{Enter}");
    await waitFor(() =>
      expect(state.posted).toEqual([{ content: "UN", provider_id: 3, model: "fake-echo", parent_id: null, client: CLIENT, checks: true }]),
    );
  });

  it("keeps the files of the message, except those taken off", async () => {
    const user = userEvent.setup();
    const file = (id: number, filename: string) => ({ id, filename, mime_type: "text/plain", size: 10 });
    const state = backend([
      { ...msg(1, "user", "Lis", null), attachments: [file(4, "a.txt"), file(5, "b.txt")] },
      msg(2, "assistant", "Lu", 1),
    ]);
    const done = gate();
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        state.posted.push(await request.json());
        return streamed([sse("user_message", { id: 9, parent_id: null }), done.promise]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.click((await screen.findAllByRole("button", { name: "Modifier" }))[0]);
    await user.click(screen.getByRole("button", { name: "Retirer b.txt" }));
    await user.click(screen.getByRole("textbox", { name: "Modifier le message" }));
    await user.keyboard("{Enter}"); // a file taken off is a change
    await waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]).toMatchObject({ content: "Lis", parent_id: null, attachment_ids: [4] });
    // Shown with the question at once.
    expect(screen.getByText("a.txt")).toBeInTheDocument();
    expect(screen.queryByText("b.txt")).not.toBeInTheDocument();
    done.open();
  });

  it("every message has a Copy button", async () => {
    backend(ORIGINAL);
    renderAppAt("/c/7");
    await screen.findByText("trois");
    expect(screen.getAllByRole("button", { name: "Copier" })).toHaveLength(6);
  });
});

describe("EditBox", () => {
  it("Send waits for a change; Shift + Enter adds a line; Cancel closes", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onCancel = vi.fn();
    render(<EditBox initial="deux" onSend={onSend} onCancel={onCancel} />);
    const send = screen.getByRole("button", { name: "Envoyer" });
    expect(send).toBeDisabled(); // unchanged
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Shift>}{Enter}{/Shift}et demi");
    expect(screen.getByRole("textbox")).toHaveValue("deux\net demi");
    await user.click(send);
    expect(onSend).toHaveBeenCalledWith("deux\net demi", []);
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
