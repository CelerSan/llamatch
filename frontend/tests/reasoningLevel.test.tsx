import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation } from "../src/api/conversations.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-11-21T10:00:00Z";
const DONE =
  'event: user_message\ndata: {"id": 10, "parent_id": null}\n\nevent: assistant_start\ndata: {"id": 11, "parent_id": 10, "provider_id": 3, "model": "fake-echo"}\n\nevent: assistant_end\ndata: {"id": 11, "status": "complete", "metadata": {}}\n\n';

function capture() {
  const bodies: Record<string, unknown>[] = [];
  server.use(
    http.post("*/api/conversations", () =>
      HttpResponse.json({ id: 7, title: "x", created_at: NOW, updated_at: NOW }, { status: 201 }),
    ),
    http.post("*/api/conversations/7/messages", async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      return new HttpResponse(DONE, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  return bodies;
}

function conversation(reasoning_level: Conversation["reasoning_level"]) {
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Réflexion",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        reasoning_level,
        messages: [],
      } satisfies Conversation),
    ),
  );
}

describe("reasoning level in the composer (step 32d)", () => {
  it("new conversation: automatic by default (nothing sent), a chosen level is sent", async () => {
    const user = userEvent.setup();
    const bodies = capture();
    conversation(null);
    renderAppAt("/");
    // A button opening a menu (radio items), always saying the level.
    const picker = await screen.findByRole("button", { name: /^Réflexion : / });
    expect(picker).toHaveTextContent("Réflexion : Auto");
    await user.click(picker);
    await user.click(await screen.findByRole("menuitemradio", { name: "Désactivée" }));
    expect(picker).toHaveTextContent("Désactivée");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(bodies[0]).toMatchObject({ content: "Bonjour", reasoning_level: "off" }));
  });

  it("a conversation shows its saved level; it is only sent once changed", async () => {
    const user = userEvent.setup();
    const bodies = capture();
    conversation("high");
    renderAppAt("/c/7");
    const picker = await screen.findByRole("button", { name: /^Réflexion : / });
    await waitFor(() => expect(picker).toHaveTextContent("Haute"));
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Un{Enter}");
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("reasoning_level");
    await user.click(picker);
    expect(await screen.findByRole("menuitemradio", { name: "Haute" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "Automatique (réglage du modèle)" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Envoyer" })).toBeInTheDocument());
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Deux");
    await waitFor(() => expect(screen.getByRole("button", { name: "Envoyer" })).toBeEnabled());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(bodies[1]).toMatchObject({ content: "Deux", reasoning_level: "auto" }));
  });
});

describe("composer toolbar (redesign)", () => {
  it("[+] · Réflexion · Envoyer; the model is above the conversation", async () => {
    conversation(null);
    server.use(http.get("*/api/mcp/available", () => HttpResponse.json({ available: true })));
    renderAppAt("/");
    const model = await screen.findByRole("button", { name: /^Modèle : / });
    const form = screen.getByRole("textbox", { name: "Message" }).closest("form")!;
    expect(within(form).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Ajouter",
      "Réflexion : Auto",
      "Envoyer",
    ]);
    expect(form).not.toContainElement(model);
    expect(model.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
