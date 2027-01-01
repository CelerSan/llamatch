/** A server that stops answering is announced, and the page recovers by itself (U35). */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { renderAppAt } from "./render.tsx";
import { ALICE, server } from "./server.ts";

const BANNER = "Serveur injoignable, nouvelle tentative…";
const NOW = "2027-01-01T10:00:00Z";

/** Every call to the API fails, as with a stopped server, until `up`. */
function outage() {
  const state = { down: true, asked: 0 };
  server.use(
    http.all("*/api/*", ({ request }) => {
      if (new URL(request.url).pathname === "/api/health") state.asked += 1;
      return state.down ? HttpResponse.error() : undefined; // undefined: the next handler
    }),
  );
  return state;
}

function conversation() {
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7", title: "Essai", created_at: NOW, updated_at: NOW, current_leaf_id: null,
        last_provider_id: 2, last_model: "Qwen3.6-35B-A3B", messages: [],
      }),
    ),
  );
}

afterEach(() => window.dispatchEvent(new Event("online")));

describe("a server that does not answer", () => {
  it("is announced without any click, and no longer once it is back", async () => {
    conversation();
    const gone = outage();
    gone.down = false;
    renderAppAt("/c/7");
    const field = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(field).toBeEnabled()); // the models are read
    await userEvent.type(field, "texte en cours");
    expect(field).toHaveValue("texte en cours");
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();

    gone.down = true;
    window.dispatchEvent(new Event("offline"));
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(gone.asked).toBeGreaterThanOrEqual(2); // never on one failed try

    gone.down = false;
    await waitFor(() => expect(screen.queryByText(BANNER)).not.toBeInTheDocument());
    // The page stayed as it was, with what was being typed.
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("texte en cours");
  });

  it("who was logged in is found again when the page was opened during the outage", async () => {
    conversation();
    const gone = outage();
    server.use(http.get("*/api/auth/me", () => (gone.down ? HttpResponse.error() : HttpResponse.json(ALICE))));
    renderAppAt("/c/7");
    expect(await screen.findByRole("heading", { name: "Connexion à Llamatch" })).toBeInTheDocument();
    await waitFor(() => expect(gone.asked).toBeGreaterThanOrEqual(3));
    gone.down = false;
    expect(await screen.findByRole("textbox", { name: "Message" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/c/7");
  });

  it("without internet, a server that answers is still read (the browser only says « offline »)", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("*/api/personas", () => HttpResponse.json([])),
      http.get("*/api/commands", () => HttpResponse.json([])),
    );
    renderAppAt("/settings/personas");
    expect(await screen.findByText("Aucune persona pour l'instant.")).toBeInTheDocument();
    window.dispatchEvent(new Event("offline"));
    await user.click(screen.getByRole("link", { name: "Commandes" }));
    expect(await screen.findByText(/^Aucune commande/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
  });

  it("a single failed call is not an outage", async () => {
    let asked = 0;
    server.use(
      http.get("*/api/conversations/7", () => new HttpResponse("Bad gateway", { status: 502 })),
      http.get("*/api/health", () => {
        asked += 1;
        return HttpResponse.json({ status: "ok", version: "1.0.0", db: "ok" });
      }),
    );
    renderAppAt("/c/7");
    expect(await screen.findByText("Erreur 502")).toBeInTheDocument();
    await waitFor(() => expect(asked).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
  });
});
