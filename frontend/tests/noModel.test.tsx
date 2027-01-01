/** No model at all: a card takes the place of the message input and says what to do (U03). */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderAppAt } from "./render.tsx";
import { ALICE, server } from "./server.ts";

const MODEL = {
  provider_id: 2, provider_name: "Qwen 35B", model_id: "Qwen3.6-35B-A3B",
  supports_vision: false, supports_video: false, supports_audio: false, context_length: null,
  detected: { vision: null, video: null, audio: null, context_length: null },
};
const input = () => screen.queryByRole("textbox", { name: "Message" });

function models(list: object[], providers: object[] = []) {
  server.use(
    http.get("*/api/models", () => HttpResponse.json(list)),
    http.get("*/api/admin/providers", () => HttpResponse.json(providers)),
  );
}

describe("no model available", () => {
  it("an administrator without a provider is led to add one", async () => {
    models([]);
    renderAppAt("/");
    expect(await screen.findByRole("heading", { name: "Ajoute un fournisseur pour commencer" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ajouter un fournisseur" })).toHaveAttribute("href", "/admin/providers");
    expect(input()).not.toBeInTheDocument();
  });

  it("with a provider that gives no usable model, says so; the input comes back on a new try", async () => {
    const user = userEvent.setup();
    models([{ ...MODEL, hidden: true }], [{ id: 2, name: "Qwen 35B", enabled: true }]);
    renderAppAt("/");
    expect(await screen.findByText(/^Le fournisseur ne répond pas/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir les fournisseurs" })).toHaveAttribute("href", "/admin/providers");
    models([MODEL]);
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(input()).toBeEnabled());
  });

  it("a user is told to ask the administrator, and providers are not read", async () => {
    let asked = false;
    models([]);
    server.use(
      http.get("*/api/auth/me", () => HttpResponse.json(ALICE)),
      http.get("*/api/admin/providers", () => {
        asked = true;
        return new HttpResponse(null, { status: 403 });
      }),
    );
    renderAppAt("/");
    expect(await screen.findByText(/^Demande à ton administrateur d'ajouter un modèle/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /fournisseur/ })).not.toBeInTheDocument();
    expect(asked).toBe(false);
  });
});
