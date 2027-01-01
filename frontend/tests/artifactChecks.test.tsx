import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { ArtifactDetail, ArtifactSummary } from "../src/api/artifacts.ts";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { mermaidError } from "../src/artifacts/browserCheck.ts";
import { renderAppAt, PLUS } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-12-09T10:00:00Z";

function sse(event: string, data: object) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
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

const SUMMARY: ArtifactSummary = {
  id: "art_flux01",
  conversation_id: "7",
  type: "mermaid",
  title: "Flux",
  latest_version: 1,
  incomplete_versions: [],
  created_at: NOW,
  updated_at: NOW,
};

function backend(messages: Message[], extra: Partial<Conversation> = {}) {
  const state = { posted: [] as Record<string, unknown>[], checks: [] as Record<string, unknown>[] };
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Contrôles",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages,
        ...extra,
      } satisfies Conversation),
    ),
    http.get("*/api/conversations/7/artifacts", () => HttpResponse.json([SUMMARY])),
    http.get("*/api/artifacts/art_flux01", () =>
      HttpResponse.json({
        ...SUMMARY,
        version: 1,
        content: "flowchart LR\n  A[Commande] --> B[Cuisine\n  B ==>> C",
        author: "llm",
        message_id: 11,
        version_created_at: NOW,
      } satisfies ArtifactDetail),
    ),
    http.post("*/api/messages/:id/artifact-checks", async ({ request, params }) => {
      state.checks.push({ message: params.id, ...((await request.json()) as object) });
      return new HttpResponse(null, { status: 204 });
    }),
    http.post("*/api/conversations/7/messages", async ({ request }) => {
      state.posted.push((await request.json()) as Record<string, unknown>);
      return new HttpResponse(
        [
          sse("user_message", { id: 10, parent_id: null }),
          sse("assistant_start", { id: 11, parent_id: 10, provider_id: 3, model: "fake-echo" }),
          sse("artifact_start", { id: "art_flux01", artifact_type: "mermaid", title: "Flux", update: false }),
          sse("artifact_end", {
            id: "art_flux01",
            artifact_type: "mermaid",
            title: "Flux",
            version: 1,
            incomplete: false,
            check: "mermaid",
          }),
          sse("content_delta", { text: "[[artifact:art_flux01:v1]]" }),
          sse("assistant_end", { id: 11, status: "complete", metadata: {} }),
        ].join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }),
  );
  return state;
}

describe("Mermaid checked by the browser (step 36b)", () => {
  it("Mermaid's parser tells what is wrong", async () => {
    expect(await mermaidError("flowchart LR\n  A[Commande] --> B[Cuisine]")).toBeNull();
    expect(await mermaidError("flowchart LR\n  A[Commande] --> B[Cuisine\n  B ==>> C")).toMatch(/error/i);
  });

  it("a diagram the answer waits for is checked and the result sent", async () => {
    const user = userEvent.setup();
    const state = backend([]);
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "#casse-mermaid{Enter}");
    await waitFor(() => expect(state.checks).toHaveLength(1), { timeout: 10000 });
    expect(state.posted[0]).toMatchObject({ checks: true });
    expect(state.checks[0]).toMatchObject({ message: "11", artifact_id: "art_flux01", version: 1 });
    expect(String(state.checks[0].error)).toMatch(/error/i);
  });
});

describe("what is still wrong (step 36b)", () => {
  it("is said under the artifact's card", async () => {
    backend([
      message({ id: 1, role: "user", content: "#casse-json-toujours" }),
      message({
        id: 2,
        role: "assistant",
        parent_id: 1,
        content: "Voici.\n\n[[artifact:art_flux01:v1]]",
        metadata: { artifact_problems: [{ id: "art_flux01", version: 1, error: "le JSON est invalide ligne 1" }] },
      }),
    ]);
    renderAppAt("/c/7");
    expect(await screen.findByRole("alert")).toHaveTextContent("Problème : le JSON est invalide ligne 1");
  });
});

describe("« Corriger automatiquement » switch (step 36b)", () => {
  it("is under « Artefacts », shows the conversation's choice, and is sent", async () => {
    const user = userEvent.setup();
    const state = backend([], { autofix_enabled: false });
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.click(await screen.findByRole("button", { name: PLUS }));
    const toggle = await screen.findByRole("switch", { name: "Corriger automatiquement" });
    await waitFor(() => expect(toggle).not.toBeChecked());
    await user.click(toggle);
    await user.click(screen.getByRole("switch", { name: "Artefacts" }));
    expect(screen.queryByRole("switch", { name: "Corriger automatiquement" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Artefacts" }));
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(state.posted[0]).toMatchObject({ autofix: true, artifacts: true }));
  });
});
