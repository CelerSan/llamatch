import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { LibraryModel, LibraryProvider } from "../src/api/library.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NONE = { vision: null, video: null, audio: null, context_length: null };

function model(provider_id: number, provider_name: string, model_id: string, extra: object = {}): LibraryModel {
  return {
    provider_id,
    provider_name,
    model_id,
    supports_vision: false,
    supports_video: false,
    supports_audio: false,
    context_length: null,
    detected: NONE,
    video_cost: null,
    hidden: false,
    favorite: false,
    manual: false,
    visibility: "all",
    roles: [],
    missing: false,
    ...extra,
  } as LibraryModel;
}

const LIBRARY: LibraryProvider[] = [
  {
    id: 2,
    name: "Qwen 35B",
    type: "openai_compatible",
    enabled: true,
    error: null,
    models: [
      model(2, "Qwen 35B", "Qwen3.6-35B-A3B", { supports_vision: true, supports_video: true, context_length: 65_536, roles: ["default"] }),
      model(2, "Qwen 35B", "ancien-modele", { roles: ["title"], missing: true }),
    ],
  },
  {
    id: 3,
    name: "Faux LLM",
    type: "openai_compatible",
    enabled: true,
    error: null,
    models: [
      model(3, "Faux LLM", "fake-echo", { favorite: true }),
      model(3, "Faux LLM", "fake-slow", { hidden: true, visibility: "hidden" }),
      model(3, "Faux LLM", "mon-modele", { manual: true }),
    ],
  },
  { id: 4, name: "Ailleurs", type: "openai_compatible", enabled: true, error: "Le serveur ne répond pas à cette adresse.", models: [] },
];

function backend() {
  const favorites: unknown[] = [];
  server.use(
    http.get("*/api/admin/models", () => HttpResponse.json(LIBRARY)),
    http.get("*/api/admin/model-settings", () => HttpResponse.json([])),
    http.put("*/api/admin/models/favorite", async ({ request }) => {
      favorites.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return favorites;
}

function rows(region: HTMLElement) {
  return within(region)
    .getAllByRole("button", { name: /^(?!Mettre|Retirer)/ })
    .map((b) => b.textContent);
}

describe("model library (Administration > Modèles)", () => {
  it("groups models by provider, favourites first, with their roles and states", async () => {
    backend();
    renderAppAt("/admin/models");
    const faux = await screen.findByRole("region", { name: "Faux LLM" });
    expect(within(faux).getByText("2/3 affichés")).toBeInTheDocument();
    expect(rows(faux)[0]).toMatch(/^fake-echo/);
    expect(within(faux).getByRole("button", { name: /^fake-slow/ })).toHaveTextContent("Masqué");
    expect(within(faux).getByRole("button", { name: /^mon-modele/ })).toHaveTextContent("Ajouté à la main");
    const qwen = screen.getByRole("region", { name: "Qwen 35B" });
    const main = within(qwen).getByRole("button", { name: /^Qwen3\.6/ });
    expect(main).toHaveTextContent("Défaut");
    expect(main).toHaveTextContent("Vision");
    expect(main).toHaveTextContent("64 k");
    expect(within(qwen).getByRole("button", { name: /^ancien-modele/ })).toHaveTextContent("Absent");
    expect(screen.getByRole("region", { name: "Ailleurs" })).toHaveTextContent(
      "Modèles indisponibles : Le serveur ne répond pas à cette adresse.",
    );
    expect(screen.getByText("Choisis un modèle pour voir et ajuster ses réglages.")).toBeInTheDocument();
  });

  it("search, capability filter and « shown only »", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/admin/models");
    await screen.findByRole("region", { name: "Faux LLM" });
    await user.type(screen.getByRole("textbox", { name: "Rechercher un modèle" }), "echo");
    expect(screen.queryByRole("region", { name: "Qwen 35B" })).not.toBeInTheDocument();
    await user.clear(screen.getByRole("textbox", { name: "Rechercher un modèle" }));
    await user.click(screen.getByRole("button", { name: "Vidéo" }));
    expect(screen.getByRole("button", { name: "Vidéo" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("region", { name: "Faux LLM" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Vidéo" }));
    await user.click(screen.getByRole("checkbox", { name: "Affichés seulement" }));
    const faux = screen.getByRole("region", { name: "Faux LLM" });
    expect(within(faux).queryByRole("button", { name: /^fake-slow/ })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Fournisseur" }), "2");
    expect(screen.queryByRole("region", { name: "Faux LLM" })).not.toBeInTheDocument();
  });

  it("the star toggles a favourite", async () => {
    const user = userEvent.setup();
    const favorites = backend();
    renderAppAt("/admin/models");
    const faux = await screen.findByRole("region", { name: "Faux LLM" });
    const star = within(faux).getByRole("button", { name: "Retirer fake-echo des favoris" });
    expect(star).toHaveAttribute("aria-pressed", "true");
    await user.click(star);
    await user.click(within(faux).getByRole("button", { name: "Mettre fake-slow en favori" }));
    await waitFor(() =>
      expect(favorites).toEqual([
        { provider_id: 3, model_id: "fake-echo", favorite: false },
        { provider_id: 3, model_id: "fake-slow", favorite: true },
      ]),
    );
  });

  it("a role model no longer listed shows a warning in its sheet", async () => {
    backend();
    renderAppAt("/admin/models?model=2%3A%3Aancien-modele");
    const sheet = await screen.findByRole("complementary", { name: "Fiche de ancien-modele" });
    expect(within(sheet).getByRole("alert")).toHaveTextContent(
      "Ce modèle n'est plus listé par son serveur, mais il est utilisé pour écrire les titres.",
    );
    expect(within(sheet).getByRole("button", { name: "✓ Titres des conversations" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("the sheet changes where a model is offered and closes", async () => {
    const user = userEvent.setup();
    backend();
    const sent: unknown[] = [];
    server.use(
      http.put("*/api/admin/providers/:id/model-access", async ({ request }) => {
        sent.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderAppAt("/admin/models?model=3%3A%3Afake-slow");
    const sheet = await screen.findByRole("complementary", { name: "Fiche de fake-slow" });
    const offered = within(sheet).getByRole("combobox", { name: "Proposé dans le chat à" });
    expect(offered).toHaveValue("hidden");
    expect(within(sheet).getByText("Les conversations qui l'utilisent continuent de fonctionner.")).toBeInTheDocument();
    await user.selectOptions(offered, "admins");
    await waitFor(() => expect(sent).toEqual([{ model_id: "fake-slow", visibility: "admins" }]));
    await user.click(within(sheet).getByRole("button", { name: "Fermer la fiche" }));
    expect(screen.queryByRole("complementary", { name: /Fiche de/ })).not.toBeInTheDocument();
  });
});

describe("model picker of the chat", () => {
  it("leaves hidden models out and shows favourites first", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("*/api/models", () =>
        HttpResponse.json([
          model(3, "Faux LLM", "fake-echo"),
          model(3, "Faux LLM", "fake-slow", { hidden: true }),
          model(2, "Qwen 35B", "Qwen3.6-35B-A3B", { favorite: true }),
        ]),
      ),
    );
    renderAppAt("/");
    const trigger = await screen.findByRole("button", { name: /^Modèle : / });
    // A new conversation starts with the favourite (no default, nothing remembered).
    expect(trigger).toHaveAccessibleName("Modèle : Qwen3.6-35B-A3B (Qwen 35B)");
    await user.click(trigger);
    const list = screen.getByRole("listbox", { name: "Modèles" });
    const groups = within(list).getAllByRole("group");
    expect(groups.map((g) => g.firstChild?.textContent)).toEqual(["Favoris", "Faux LLM"]);
    expect(within(list).queryByRole("option", { name: /fake-slow/ })).not.toBeInTheDocument();
    expect(within(groups[0]).getByRole("option")).toHaveTextContent("Qwen3.6-35B-A3BQwen 35B");
  });
});

describe("accessibility of the administration pages (axe-core)", () => {
  async function violations() {
    const { default: axe } = await import("axe-core");
    const results = await axe.run(
      { exclude: [['[data-testid="location"]']] },
      { resultTypes: ["violations"], rules: { region: { enabled: false } } },
    );
    return results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`);
  }

  it.each(["light", "dark"])("providers and models, %s theme", async (theme) => {
    document.documentElement.lang = "fr";
    document.title = "Llamatch";
    document.documentElement.dataset.theme = theme;
    backend();
    server.use(
      http.get("*/api/admin/providers", () =>
        HttpResponse.json([
          { id: 2, name: "Qwen 35B", type: "openai_compatible", base_url: "http://localhost:10000/v1", enabled: true, has_api_key: false, api_key_last4: null, created_at: "", updated_at: "" },
        ]),
      ),
      http.get("*/api/admin/providers/:id/models", () =>
        HttpResponse.json([{ id: "Qwen3.6-35B-A3B", owned_by: null, visibility: "all", manual: false }]),
      ),
    );
    const { unmount } = renderAppAt("/admin/providers");
    await screen.findByText("Qwen3.6-35B-A3B");
    expect(await violations()).toEqual([]);
    unmount();
    renderAppAt("/admin/models?model=3%3A%3Afake-echo");
    await screen.findByRole("complementary", { name: "Fiche de fake-echo" });
    expect(await violations()).toEqual([]);
    delete document.documentElement.dataset.theme;
  });
});
