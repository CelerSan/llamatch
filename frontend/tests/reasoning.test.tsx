import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import ReasoningBlock from "../src/chat/ReasoningBlock.tsx";
import { formatDuration } from "../src/chat/reasoningDuration.ts";
import CollapsibleBlock from "../src/components/ui/CollapsibleBlock.tsx";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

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

function message(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-thinker",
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

function conversation(messages: Message[]) {
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Énigme",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages,
      } satisfies Conversation),
    ),
  );
}

describe("reasoning block", () => {
  it("a saved answer: folded, with its duration, opens on click and with Enter", async () => {
    const user = userEvent.setup();
    conversation([
      message({ id: 1, role: "user", content: "bonjour" }),
      message({
        id: 2,
        role: "assistant",
        parent_id: 1,
        content: "Après réflexion, bonjour !",
        reasoning: "Je réfléchis étape par étape.",
        metadata: { reasoning_ms: 2400 },
      }),
    ]);
    renderAppAt("/c/7");
    const toggle = await screen.findByRole("button", { name: "Réflexion (2,4 s)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Je réfléchis étape par étape.")).not.toBeInTheDocument();
    expect(screen.getByText("Après réflexion, bonjour !")).toBeInTheDocument();

    await user.click(toggle);
    expect(screen.getByText("Je réfléchis étape par étape.")).toBeVisible();
    toggle.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "false"));
  });

  it("while streaming: open as the model thinks, folded when the answer starts, then timed", async () => {
    const user = userEvent.setup();
    conversation([]);
    const answer = gate();
    const end = gate();
    server.use(
      http.post("*/api/conversations/7/messages", () =>
        streamed([
          sse("user_message", { id: 10, parent_id: null }),
          sse("assistant_start", { id: 11, parent_id: 10, provider_id: 3, model: "fake-thinker" }),
          sse("reasoning_delta", { text: "Hmm, une énigme…" }),
          answer.promise,
          sse("content_delta", { text: "La réponse est 42." }),
          end.promise,
          sse("assistant_end", { id: 11, status: "complete", metadata: { reasoning_ms: 12400 } }),
        ]),
      ),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Une énigme{Enter}");

    const thinking = await screen.findByRole("button", { name: /^Réflexion en cours… \d+ s$/ });
    expect(thinking).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Hmm, une énigme…")).toBeVisible();

    answer.open();
    expect(await screen.findByText("La réponse est 42.")).toBeInTheDocument();
    const folded = screen.getByRole("button", { name: "Réflexion" });
    await waitFor(() => expect(folded).toHaveAttribute("aria-expanded", "false"));

    end.open();
    expect(await screen.findByRole("button", { name: "Réflexion (12 s)" })).toBeInTheDocument();
  });

  it("a choice made by the user is kept (closed while thinking stays closed)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ReasoningBlock reasoning="Je pense…" thinking durationMs={null} />);
    const toggle = screen.getByRole("button", { name: /^Réflexion en cours/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    rerender(<ReasoningBlock reasoning="Je pense… encore" thinking durationMs={null} />);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    rerender(<ReasoningBlock reasoning="Je pense… encore" thinking={false} durationMs={3000} />);
    expect(screen.getByRole("button", { name: "Réflexion (3,0 s)" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});

describe("CollapsibleBlock (generic)", () => {
  it("folded by default; a busy block shows a loading indicator", () => {
    const { container } = render(
      <CollapsibleBlock title="Action" busy>
        détails
      </CollapsibleBlock>,
    );
    expect(screen.getByRole("button", { name: "Action" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("détails")).not.toBeInTheDocument();
    expect(container.querySelector("[data-testid=loading-indicator]")).not.toBeNull();
  });
});

describe("formatDuration", () => {
  it("short, then whole seconds, then minutes", () => {
    expect(formatDuration(400)).toBe("0,4 s");
    expect(formatDuration(2400)).toBe("2,4 s");
    expect(formatDuration(12400)).toBe("12 s");
    expect(formatDuration(65_000)).toBe("1 min 05 s");
  });
});

describe("Administration > Modèles", () => {
  it("the option to send past reasoning back is off by default and can be switched on", async () => {
    const user = userEvent.setup();
    let saved: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/admin/model-settings", () => HttpResponse.json([])),
      http.put("*/api/admin/model-settings", async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(saved);
      }),
    );
    renderAppAt("/admin/models?model=3%3A%3Afake-echo");
    const option = await screen.findByRole("switch", { name: "Renvoyer les réflexions au modèle" });
    expect(option).not.toBeChecked();
    await user.click(option);
    const card = option.closest("form") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved?.include_reasoning).toBe(true));
  });
});
