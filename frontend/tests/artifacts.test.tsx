import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  type ArtifactSummary,
  splitReferences,
  withoutReferences,
} from "../src/api/artifacts.ts";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-12-08T10:00:00Z";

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
    model: "fake-artifact",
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

function artifact(fields: Partial<ArtifactSummary> = {}): ArtifactSummary {
  return {
    id: "art_a1b2c3",
    conversation_id: "7",
    type: "html",
    title: "Page de bienvenue",
    latest_version: 1,
    incomplete_versions: [],
    created_at: NOW,
    updated_at: NOW,
    ...fields,
  };
}

/** Conversation 7 with `saved` messages and `artifacts`; the bodies posted are kept. */
function backend(saved: Message[], artifacts: ArtifactSummary[], extra: Partial<Conversation> = {}) {
  const state = { saved, artifacts, posted: [] as Record<string, unknown>[] };
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Artefacts",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: state.saved,
        ...extra,
      } satisfies Conversation),
    ),
    http.get("*/api/conversations/7/artifacts", () => HttpResponse.json(state.artifacts)),
  );
  return state;
}

describe("artifact references (step 34)", () => {
  it("cuts an answer into text and references, in order", () => {
    expect(splitReferences("Voici [[artifact:art_x1:v2]] fin")).toEqual([
      { kind: "text", text: "Voici " },
      { kind: "artifact", id: "art_x1", version: 2 },
      { kind: "text", text: " fin" },
    ]);
    expect(splitReferences("[[artifact:art_a:v1]][[artifact:art_b:v3]]")).toEqual([
      { kind: "artifact", id: "art_a", version: 1 },
      { kind: "artifact", id: "art_b", version: 3 },
    ]);
    expect(splitReferences("[[artifact:ART_X:v1]] [[artifact:art_x]]")).toEqual([
      { kind: "text", text: "[[artifact:ART_X:v1]] [[artifact:art_x]]" },
    ]);
  });

  it("reads and copies the answer with the artifact's title instead of its reference", () => {
    const titles: Record<string, string> = { art_a: "Page" };
    expect(withoutReferences("Voici [[artifact:art_a:v1]]. [[artifact:art_z:v1]]", (id) => titles[id])).toBe(
      "Voici « Page ». ",
    );
  });
});

describe("artifact cards in the thread (step 34)", () => {
  it("a saved answer shows a card in place of its artifact, with version and state", async () => {
    backend(
      [
        message({ id: 1, role: "user", content: "crée" }),
        message({
          id: 2,
          role: "assistant",
          parent_id: 1,
          content:
            "Voici une page.\n\n[[artifact:art_a1b2c3:v2]]\n\nEt un schéma coupé :\n\n[[artifact:art_d4e5f6:v1]]",
        }),
      ],
      [
        artifact({ latest_version: 2 }),
        artifact({ id: "art_d4e5f6", type: "mermaid", title: "Schéma", incomplete_versions: [1] }),
      ],
    );
    renderAppAt("/c/7");
    const page = await screen.findByRole("group", { name: "Artefact : Page de bienvenue" });
    expect(within(page).getByText("v2")).toBeInTheDocument();
    expect(within(page).getByText("Page HTML · art_a1b2c3")).toBeInTheDocument();
    expect(within(page).queryByText("Inachevé")).not.toBeInTheDocument();
    const schema = screen.getByRole("group", { name: "Artefact : Schéma" });
    expect(within(schema).getByText("Inachevé")).toBeInTheDocument();
    expect(within(schema).getByText("Diagramme · art_d4e5f6")).toBeInTheDocument();
    // The text around the cards is still Markdown, and the reference itself is never shown.
    expect(screen.getByText("Voici une page.")).toBeInTheDocument();
    expect(screen.getByText("Et un schéma coupé :")).toBeInTheDocument();
    expect(screen.queryByText(/\[\[artifact:/)).not.toBeInTheDocument();
  });

  it("an artifact that no longer exists is shown as not found", async () => {
    backend(
      [
        message({ id: 1, role: "user", content: "crée" }),
        message({ id: 2, role: "assistant", parent_id: 1, content: "[[artifact:art_000000:v1]]" }),
      ],
      [],
    );
    renderAppAt("/c/7");
    const card = await screen.findByRole("group", { name: "Artefact : art_000000" });
    expect(within(card).getByText("Artefact introuvable")).toBeInTheDocument();
  });

  it("while the model writes it: a card that counts, then the finished card", async () => {
    const user = userEvent.setup();
    const state = backend([], []);
    const middle = gate();
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        state.posted.push((await request.json()) as Record<string, unknown>);
        return streamed([
          sse("user_message", { id: 10, parent_id: null }),
          sse("assistant_start", { id: 11, parent_id: 10, provider_id: 3, model: "fake-artifact" }),
          sse("content_delta", { text: "Voici une page.\n\n" }),
          sse("artifact_start", {
            id: "art_a1b2c3",
            artifact_type: "html",
            title: "Page de bienvenue",
            update: false,
          }),
          sse("artifact_delta", { id: "art_a1b2c3", text: "<h1>Bonjour</h1>" }),
          sse("artifact_delta", { id: "art_a1b2c3", text: "<p>…</p>" }),
          middle.promise,
          sse("artifact_end", {
            id: "art_a1b2c3",
            artifact_type: "html",
            title: "Page de bienvenue",
            version: 1,
            incomplete: false,
          }),
          sse("content_delta", { text: "[[artifact:art_a1b2c3:v1]]" }),
          sse("content_delta", { text: "\n\nFini." }),
          middle.promise,
        ]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "crée{Enter}");

    const writing = await screen.findByRole("group", { name: "Artefact : Page de bienvenue" });
    expect(within(writing).getByText("Écriture en cours… 24 caractères")).toBeInTheDocument();
    expect(screen.queryByText(/<h1>/)).not.toBeInTheDocument(); // the code is not in the thread

    state.artifacts = [artifact()];
    middle.open();
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Artefact : Page de bienvenue" })).toHaveTextContent(
        "v1",
      ),
    );
    expect(screen.queryByText(/Écriture en cours/)).not.toBeInTheDocument();
    expect(await screen.findByText("Fini.")).toBeInTheDocument();
    // Switch untouched: nothing about artifacts is sent (the conversation keeps its choice).
    expect(state.posted[0]).not.toHaveProperty("artifacts");
  });
});

describe("« Artefacts » switch (step 34)", () => {
  it("shows the conversation's choice and sends a change with the next message", async () => {
    const user = userEvent.setup();
    const state = backend([], [], { artifacts_enabled: false });
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        state.posted.push((await request.json()) as Record<string, unknown>);
        return streamed([
          sse("user_message", { id: 10, parent_id: null }),
          sse("assistant_start", { id: 11, parent_id: 10, provider_id: 3, model: "fake-echo" }),
          sse("assistant_end", { id: 11, status: "complete", metadata: {} }),
        ]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.click(await screen.findByRole("button", { name: "Outils" }));
    const toggle = await screen.findByRole("switch", { name: "Artefacts" });
    await waitFor(() => expect(toggle).not.toBeChecked());
    await user.click(toggle);
    expect(toggle).toBeChecked();
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(state.posted[0]).toMatchObject({ artifacts: true }));
  });

  it("a new conversation sends the switch with its first message (on by default)", async () => {
    const user = userEvent.setup();
    const posted: Record<string, unknown>[] = [];
    server.use(
      http.post("*/api/conversations", () =>
        HttpResponse.json({ id: "8", title: "Bonjour", created_at: NOW, updated_at: NOW }, { status: 201 }),
      ),
      http.post("*/api/conversations/8/messages", async ({ request }) => {
        posted.push((await request.json()) as Record<string, unknown>);
        return streamed([sse("user_message", { id: 10, parent_id: null })]);
      }),
    );
    renderAppAt("/");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.click(await screen.findByRole("button", { name: "Outils" }));
    const toggle = await screen.findByRole("switch", { name: "Artefacts" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(posted[0]).toMatchObject({ artifacts: false }));
  });
});
