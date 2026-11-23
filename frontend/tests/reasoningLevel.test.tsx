import { screen, waitFor } from "@testing-library/react";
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
    // A pill opening a menu (radio items); « Réflexion » alone: automatic.
    const picker = await screen.findByRole("button", { name: "Niveau de réflexion" });
    expect(picker).toHaveTextContent("Réflexion");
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
    const picker = await screen.findByRole("button", { name: "Niveau de réflexion" });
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
  it("[+] | Réglages · Réflexion · Outils, the model next to « Envoyer »", async () => {
    conversation(null);
    server.use(http.get("*/api/mcp/available", () => HttpResponse.json({ available: true })));
    renderAppAt("/");
    const model = await screen.findByRole("button", { name: /^Modèle : / });
    const order = [
      screen.getByRole("button", { name: "Joindre un fichier" }),
      await screen.findByRole("button", { name: "Réglages du modèle" }),
      screen.getByRole("button", { name: "Niveau de réflexion" }),
      await screen.findByRole("button", { name: "Outils" }),
      model,
      screen.getByRole("button", { name: "Envoyer" }),
    ];
    for (let i = 1; i < order.length; i++)
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Same pill everywhere; on a phone only the icon shows (the text stays for screen readers).
    for (const pill of order.slice(1, 4)) {
      expect(pill).toHaveClass("h-8", "rounded-full", "px-2.5", "gap-1.5", "text-sm");
      expect(pill.querySelector("span")).toHaveClass("max-sm:sr-only");
    }
    // « Outils MCP » is on by default: the « Outils » pill looks active.
    expect(order[3]).toHaveClass("bg-accent-soft");
    expect(order[2]).not.toHaveClass("bg-accent-soft");
  });
});
