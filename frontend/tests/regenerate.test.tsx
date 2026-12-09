import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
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

function msg(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-echo",
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [fields.id],
    attachments: [],
    ...fields,
  };
}

const QUESTION = msg({ id: 1, role: "user", content: "Donne-moi un prénom" });

function variant(id: number, content: string, ids: number[]) {
  return msg({
    id,
    role: "assistant",
    parent_id: 1,
    content,
    sibling_ids: ids,
    attachments: [],
    sibling_count: ids.length,
    sibling_position: ids.indexOf(id) + 1,
  });
}

function backend(initial: Message[]) {
  const state = { messages: initial, patched: [] as unknown[], regenerated: [] as unknown[] };
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Prénoms",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: state.messages,
      } satisfies Conversation),
    ),
  );
  return state;
}

describe("regenerating an answer", () => {
  it("writes a new variant beside the old one, then shows 2/2", async () => {
    const user = userEvent.setup();
    const state = backend([QUESTION, variant(2, "Écho : Alice", [2])]);
    const done = gate();
    server.use(
      http.post("*/api/messages/2/regenerate", async ({ request }) => {
        state.regenerated.push({ url: request.url, body: await request.json() });
        state.messages = [QUESTION, variant(12, "Écho : Bérénice", [2, 12])];
        return streamed([
          sse("user_message", { id: 1, parent_id: null }),
          sse("assistant_start", { id: 12, parent_id: 1, provider_id: 3, model: "fake-echo" }),
          sse("content_delta", { text: "Écho : Bérénice" }),
          done.promise,
          sse("assistant_end", { id: 12, status: "complete", metadata: {} }),
        ]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByText("Écho : Alice");
    expect(screen.queryByRole("group", { name: "Variantes" })).not.toBeInTheDocument();
    await screen.findByRole("button", { name: /^Modèle : / });

    await user.click(screen.getByRole("button", { name: "Régénérer" }));
    expect(await screen.findByText("Écho : Bérénice")).toBeInTheDocument();
    expect(screen.queryByText("Écho : Alice")).not.toBeInTheDocument(); // replaced on screen…
    expect(state.regenerated).toEqual([
      { url: expect.stringContaining("/api/messages/2/regenerate"), body: { provider_id: 3, model: "fake-echo", client: CLIENT, checks: true } },
    ]);
    // …while it is written, variants and regeneration wait.
    const nav = screen.getByRole("group", { name: "Variantes" });
    expect(within(nav).getByText("Variante 2 sur 2")).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Variante précédente" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Régénérer" })).toBeDisabled();

    done.open();
    await waitFor(() => expect(screen.getByRole("button", { name: "Régénérer" })).toBeEnabled());
    expect(screen.getAllByRole("article", { name: "Réponse de l'assistant" })).toHaveLength(1);
    expect(within(screen.getByRole("group", { name: "Variantes" })).getByText("2/2")).toBeInTheDocument();
  });
});

describe("retrying from the question", () => {
  it("« Réessayer » under the question writes a new variant of its answer", async () => {
    const user = userEvent.setup();
    const state = backend([QUESTION, variant(2, "Écho : Alice", [2])]);
    server.use(
      http.post("*/api/messages/2/regenerate", async ({ request }) => {
        state.regenerated.push(await request.json());
        state.messages = [QUESTION, variant(12, "Écho : Bérénice", [2, 12])];
        return streamed([
          sse("user_message", { id: 1, parent_id: null }),
          sse("assistant_start", { id: 12, parent_id: 1, provider_id: 3, model: "fake-echo" }),
          sse("content_delta", { text: "Écho : Bérénice" }),
          sse("assistant_end", { id: 12, status: "complete", metadata: {} }),
        ]);
      }),
    );
    renderAppAt("/c/7");
    const question = (await screen.findByText("Donne-moi un prénom")).closest(
      "[data-role=user-message]",
    ) as HTMLElement;
    await screen.findByRole("button", { name: /^Modèle : / });
    expect(within(question).queryByRole("button", { name: /Dupliquer/ })).not.toBeInTheDocument();
    await user.click(within(question).getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Écho : Bérénice")).toBeInTheDocument();
    expect(state.regenerated).toEqual([{ provider_id: 3, model: "fake-echo", client: CLIENT, checks: true }]);
  });

  it("is unavailable while the question has no saved answer", async () => {
    backend([QUESTION]);
    renderAppAt("/c/7");
    const question = (await screen.findByText("Donne-moi un prénom")).closest(
      "[data-role=user-message]",
    ) as HTMLElement;
    expect(within(question).getByRole("button", { name: "Réessayer" })).toBeDisabled();
  });
});

describe("moving between variants", () => {
  it("arrows and counter: the chosen variant and what follows it are shown", async () => {
    const user = userEvent.setup();
    const state = backend([QUESTION, variant(9, "Écho : Chloé", [2, 5, 9])]);
    server.use(
      http.patch("*/api/conversations/7", async ({ request }) => {
        const body = (await request.json()) as { current_leaf_id: number };
        state.patched.push(body);
        const chosen = body.current_leaf_id;
        state.messages =
          chosen === 5
            ? [
                QUESTION,
                variant(5, "Écho : Bérénice", [2, 5, 9]),
                msg({ id: 6, role: "user", content: "Et un autre ?", parent_id: 5 }),
                msg({ id: 7, role: "assistant", content: "Écho : Et un autre ?", parent_id: 6 }),
              ]
            : [QUESTION, variant(chosen, chosen === 2 ? "Écho : Alice" : "Écho : Chloé", [2, 5, 9])];
        return HttpResponse.json({
          id: 7,
          title: "Prénoms",
          created_at: NOW,
          updated_at: NOW,
          current_leaf_id: chosen,
          last_provider_id: 3,
          last_model: "fake-echo",
          messages: state.messages,
        });
      }),
    );
    renderAppAt("/c/7");
    const nav = await screen.findByRole("group", { name: "Variantes" });
    expect(within(nav).getByText("3/3")).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Variante suivante" })).toBeDisabled();

    await user.click(within(nav).getByRole("button", { name: "Variante précédente" }));
    expect(await screen.findByText("Écho : Bérénice")).toBeInTheDocument();
    expect(state.patched).toEqual([{ current_leaf_id: 5 }]);
    expect(screen.getByText("Écho : Et un autre ?")).toBeInTheDocument(); // its follow-up
    const current = screen.getAllByRole("group", { name: "Variantes" })[0];
    expect(within(current).getByText("2/3")).toBeInTheDocument();

    await user.click(within(current).getByRole("button", { name: "Variante précédente" }));
    expect(await screen.findByText("Écho : Alice")).toBeInTheDocument();
    expect(screen.queryByText("Écho : Et un autre ?")).not.toBeInTheDocument();
    const first = screen.getByRole("group", { name: "Variantes" });
    expect(within(first).getByText("1/3")).toBeInTheDocument();
    expect(within(first).getByRole("button", { name: "Variante précédente" })).toBeDisabled();
    expect(state.patched).toEqual([{ current_leaf_id: 5 }, { current_leaf_id: 2 }]);
  });
});
