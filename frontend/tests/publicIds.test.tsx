import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-11-22T10:00:00Z";
const PUBLIC_ID = "Xk3f9QaZ2bLm";

describe("public ids of conversations (step 33a)", () => {
  it("opens a conversation from its 12-character public id", async () => {
    server.use(
      http.get(`*/api/conversations/${PUBLIC_ID}`, () =>
        HttpResponse.json({
          id: PUBLIC_ID,
          title: "Identifiant public",
          created_at: NOW,
          updated_at: NOW,
          current_leaf_id: null,
          last_provider_id: null,
          last_model: null,
          messages: [],
        }),
      ),
    );
    renderAppAt(`/c/${PUBLIC_ID}`);
    expect(await screen.findByRole("heading", { name: "Identifiant public" })).toBeInTheDocument();
  });

  it("an old numbered address is not found (no redirection)", async () => {
    server.use(
      http.get("*/api/conversations/67", () =>
        HttpResponse.json({ detail: "Conversation introuvable." }, { status: 404 }),
      ),
    );
    renderAppAt("/c/67");
    expect(await screen.findByRole("heading", { name: "Conversation introuvable" })).toBeInTheDocument();
  });

  it("an address that cannot be an id is not even asked to the server", async () => {
    let asked = false;
    server.use(
      http.get("*/api/conversations/*", () => {
        asked = true;
        return HttpResponse.json({ detail: "x" }, { status: 404 });
      }),
    );
    renderAppAt("/c/pas-un-identifiant");
    expect(await screen.findByRole("heading", { name: "Conversation introuvable" })).toBeInTheDocument();
    expect(asked).toBe(false);
  });
});
