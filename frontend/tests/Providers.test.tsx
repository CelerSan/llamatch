import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Provider, ProviderModel } from "../src/api/providers.ts";
import { renderAppAt } from "./render.tsx";
import { ALICE, server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";

/** A small in-memory providers backend. */
function providersBackend() {
  const providers: Provider[] = [
    {
      id: 1,
      name: "Qwen 35B",
      type: "openai_compatible",
      base_url: "http://localhost:10000/v1",
      enabled: true,
      has_api_key: false,
      api_key_last4: null,
      created_at: NOW,
      updated_at: NOW,
    },
  ];
  const models: Record<number, ProviderModel[]> = {
    1: [{ id: "Qwen3.6-35B-A3B", owned_by: "llamacpp", visibility: "all", manual: false }],
  };
  const sent: { method: string; body: unknown }[] = [];
  let nextId = 2;

  server.use(
    http.get("*/api/admin/providers", () => HttpResponse.json(providers)),
    http.post("*/api/admin/providers", async ({ request }) => {
      const body = (await request.json()) as {
        name: string;
        type: Provider["type"];
        base_url: string;
        enabled: boolean;
        api_key?: string;
      };
      sent.push({ method: "POST", body });
      if (!body.base_url.startsWith("http")) {
        return HttpResponse.json(
          {
            detail: [
              {
                loc: ["body", "base_url"],
                msg: "Value error, L'adresse doit être une URL http(s) valide, par ex. http://localhost:10000/v1",
              },
            ],
          },
          { status: 422 },
        );
      }
      const created: Provider = {
        id: nextId++,
        name: body.name,
        type: body.type,
        base_url: body.base_url,
        enabled: body.enabled,
        has_api_key: Boolean(body.api_key),
        api_key_last4: body.api_key ? body.api_key.slice(-4) : null,
        created_at: NOW,
        updated_at: NOW,
      };
      providers.push(created);
      models[created.id] = [
        { id: "fake-echo", owned_by: "llamatch-fake", visibility: "all", manual: false },
        { id: "fake-thinker", owned_by: "llamatch-fake", visibility: "all", manual: false },
      ];
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch("*/api/admin/providers/:id", async ({ params, request }) => {
      const body = (await request.json()) as Partial<Provider> & { api_key?: string | null };
      sent.push({ method: "PATCH", body });
      const provider = providers.find((p) => p.id === Number(params.id))!;
      Object.assign(provider, {
        name: body.name ?? provider.name,
        enabled: body.enabled ?? provider.enabled,
        base_url: body.base_url ?? provider.base_url,
      });
      if (body.api_key === null) Object.assign(provider, { has_api_key: false, api_key_last4: null });
      if (typeof body.api_key === "string") Object.assign(provider, { has_api_key: true, api_key_last4: body.api_key.slice(-4) });
      return HttpResponse.json(provider);
    }),
    http.delete("*/api/admin/providers/:id", ({ params }) => {
      sent.push({ method: "DELETE", body: params.id });
      providers.splice(providers.findIndex((p) => p.id === Number(params.id)), 1);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post("*/api/admin/providers/:id/test", ({ params }) =>
      Number(params.id) === 1
        ? HttpResponse.json({
            ok: false,
            duration_ms: 2,
            model_count: 0,
            error: "Le serveur ne répond pas à cette adresse.",
          })
        : HttpResponse.json({ ok: true, duration_ms: 48, model_count: 5, error: null }),
    ),
    http.get("*/api/admin/providers/:id/models", ({ params }) =>
      HttpResponse.json(models[Number(params.id)] ?? []),
    ),
    http.put("*/api/admin/providers/:id/model-access", async ({ params, request }) => {
      const body = (await request.json()) as { model_id: string; visibility: ProviderModel["visibility"] };
      sent.push({ method: "PUT", body });
      const model = models[Number(params.id)].find((m) => m.id === body.model_id)!;
      model.visibility = body.visibility;
      return new HttpResponse(null, { status: 204 });
    }),
    http.put("*/api/admin/providers/:id/model-access/all", async ({ params, request }) => {
      const body = (await request.json()) as { action: "show" | "hide" };
      sent.push({ method: "PUT all", body });
      for (const m of models[Number(params.id)]) {
        if (body.action === "hide") m.visibility = "hidden";
        else if (m.visibility === "hidden") m.visibility = "all";
      }
      return HttpResponse.json(models[Number(params.id)]);
    }),
    http.post("*/api/admin/providers/:id/manual-models", async ({ params, request }) => {
      const body = (await request.json()) as { model_id: string };
      sent.push({ method: "POST manual", body });
      models[Number(params.id)].push({ id: body.model_id, owned_by: null, visibility: "all", manual: true });
      return HttpResponse.json([body.model_id], { status: 201 });
    }),
    http.delete("*/api/admin/providers/:id/manual-models", ({ params, request }) => {
      const id = new URL(request.url).searchParams.get("model_id");
      sent.push({ method: "DELETE manual", body: id });
      models[Number(params.id)] = models[Number(params.id)].filter((m) => m.id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return sent;
}

function fill(scope: HTMLElement, label: string, value: string) {
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
}

async function openAddDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "Ajouter un fournisseur" }));
  return screen.getByRole("dialog", { name: "Ajouter un fournisseur" });
}

async function detail(name: string) {
  return screen.findByRole("article", { name });
}

describe("providers page (step 30 design)", () => {
  it("lists providers by group, the selected one on the right with its models", async () => {
    providersBackend();
    renderAppAt("/admin/providers");
    const list = await screen.findByRole("navigation", { name: "Fournisseurs configurés" });
    expect(within(list).getByText("Local")).toBeInTheDocument();
    const item = within(list).getByRole("button", { name: /Qwen 35B/ });
    expect(item).toHaveAttribute("aria-current", "true");
    expect(item).toHaveTextContent("localhost:10000");
    const card = await detail("Qwen 35B");
    expect(within(card).getByLabelText("Adresse de l'API")).toHaveValue("http://localhost:10000/v1");
    expect(within(card).getByText("Aucune clé")).toBeInTheDocument();
    expect(within(card).getByRole("status")).toHaveTextContent("Non testé");
    expect(await within(card).findByText("Qwen3.6-35B-A3B")).toBeInTheDocument();
    expect(within(card).getByText("1/1 affichés")).toBeInTheDocument();
  });

  it("adds a provider from a preset card, then tests it", async () => {
    const sent = providersBackend();
    renderAppAt("/admin/providers");
    const dialog = await openAddDialog();
    expect(within(dialog).getByRole("region", { name: "Local — sur ta machine ou ton réseau" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /llama\.cpp \(llama-server\)/ }));
    const form = screen.getByRole("dialog", { name: "Ajouter : llama.cpp (llama-server)" });
    expect(within(form).getByLabelText("Adresse de l'API")).toHaveValue("http://localhost:8080/v1");
    expect(within(form).getByLabelText("Nom")).toHaveValue("llama.cpp");
    fill(form, "Nom", "Faux LLM");
    fill(form, "Adresse de l'API", "http://localhost:9999/v1");
    fill(form, "Clé API (facultative)", "sk-test-1234");
    expect(within(form).getByLabelText("Clé API (facultative)")).toHaveAttribute("type", "password");
    fireEvent.click(within(form).getByRole("button", { name: "Ajouter et tester" }));

    const card = await detail("Faux LLM");
    expect(within(card).getByText("••••••••1234")).toBeInTheDocument();
    expect(await within(card).findByText("Connecté · 5 modèles · 48 ms")).toBeInTheDocument();
    expect(sent[0]).toEqual({
      method: "POST",
      body: {
        name: "Faux LLM",
        type: "openai_compatible",
        base_url: "http://localhost:9999/v1",
        enabled: true,
        api_key: "sk-test-1234",
      },
    });
    const list = screen.getByRole("navigation", { name: "Fournisseurs configurés" });
    expect(within(list).getByRole("button", { name: /Faux LLM/ })).toHaveAttribute("aria-current", "true");
  });

  it("Anthropic and Google: their card chooses the type of API (step 30)", async () => {
    const sent = providersBackend();
    renderAppAt("/admin/providers");
    const dialog = await openAddDialog();
    const cloud = within(dialog).getByRole("region", { name: "Cloud — services en ligne" });
    fireEvent.click(within(cloud).getByRole("button", { name: /Anthropic \(Claude\)/ }));
    const form = screen.getByRole("dialog", { name: "Ajouter : Anthropic (Claude)" });
    expect(within(form).getByLabelText("Adresse de l'API")).toHaveValue("https://api.anthropic.com/v1");
    expect(within(form).getByRole("link", { name: "Obtenir une clé" })).toHaveAttribute(
      "href",
      "https://console.anthropic.com/settings/keys",
    );
    fill(form, "Clé API", "sk-ant-1234");
    fireEvent.click(within(form).getByRole("button", { name: "Ajouter et tester" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ body: { name: "Anthropic", type: "anthropic" } });
    const card = await detail("Anthropic");
    expect(within(card).getByLabelText("Type d'API")).toHaveValue("anthropic");
    const list = screen.getByRole("navigation", { name: "Fournisseurs configurés" });
    expect(within(list).getByText("Cloud")).toBeInTheDocument();
  });

  it("shows the validation error in French", async () => {
    providersBackend();
    renderAppAt("/admin/providers");
    const dialog = await openAddDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: /Compatible OpenAI/ }));
    const form = screen.getByRole("dialog", { name: "Ajouter : Compatible OpenAI" });
    fill(form, "Nom", "Cassé");
    fill(form, "Adresse de l'API", "localhost");
    fireEvent.click(within(form).getByRole("button", { name: "Ajouter et tester" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "L'adresse doit être une URL http(s) valide, par ex. http://localhost:10000/v1",
    );
  });

  it("renames in place, replaces and removes the key", async () => {
    const sent = providersBackend();
    renderAppAt("/admin/providers");
    const card = await detail("Qwen 35B");
    const name = within(card).getByLabelText("Nom du fournisseur");
    fireEvent.change(name, { target: { value: "Qwen local" } });
    fireEvent.blur(name);
    await waitFor(() => expect(sent.at(-1)).toEqual({ method: "PATCH", body: { name: "Qwen local" } }));

    const renamed = await detail("Qwen local");
    fireEvent.click(within(renamed).getByRole("button", { name: "Ajouter une clé" }));
    fill(renamed, "Nouvelle clé API", "sk-neuve-5678");
    expect(within(renamed).getByRole("status")).toHaveTextContent("Modifications à enregistrer");
    fireEvent.click(within(renamed).getByRole("button", { name: "Enregistrer et tester" }));
    await waitFor(() =>
      expect(sent.find((r) => r.method === "PATCH" && (r.body as { api_key?: string }).api_key)).toEqual({
        method: "PATCH",
        body: { type: "openai_compatible", base_url: "http://localhost:10000/v1", api_key: "sk-neuve-5678" },
      }),
    );
    expect(await within(renamed).findByText("••••••••5678")).toBeInTheDocument();
    fireEvent.click(within(renamed).getByRole("button", { name: "Supprimer la clé" }));
    const question = await screen.findByRole("dialog", { name: /^Supprimer la clé de/ });
    expect(sent.at(-1)?.body).not.toEqual({ api_key: null });
    fireEvent.click(within(question).getByRole("button", { name: "Supprimer la clé" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ method: "PATCH", body: { api_key: null } }));
    expect(await within(renamed).findByText("Aucune clé")).toBeInTheDocument();
  });

  it("switches a provider off from its header", async () => {
    const sent = providersBackend();
    renderAppAt("/admin/providers");
    const card = await detail("Qwen 35B");
    fireEvent.click(within(card).getByRole("switch", { name: "Activé" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ method: "PATCH", body: { enabled: false } }));
    expect(await within(card).findByText("Fournisseur désactivé.")).toBeInTheDocument();
  });

  it("deletes a provider only after confirmation", async () => {
    const sent = providersBackend();
    renderAppAt("/admin/providers");
    const card = await detail("Qwen 35B");
    fireEvent.click(within(card).getByRole("button", { name: "Supprimer ce fournisseur" }));
    const confirm = screen.getByRole("dialog", { name: "Supprimer « Qwen 35B » ?" });
    expect(sent).toEqual([]);
    fireEvent.click(within(confirm).getByRole("button", { name: "Oui, supprimer" }));
    expect(await screen.findByText("Aucun fournisseur configuré.")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Qwen 35B" })).not.toBeInTheDocument();
    expect(sent).toEqual([{ method: "DELETE", body: "1" }]);
  });

  it("shows the connection test result on its line (failure and success)", async () => {
    providersBackend();
    renderAppAt("/admin/providers");
    const card = await detail("Qwen 35B");
    fireEvent.click(within(card).getByRole("button", { name: "Tester la connexion" }));
    expect(await within(card).findByText("Erreur — Le serveur ne répond pas à cette adresse.")).toBeInTheDocument();
    const list = screen.getByRole("navigation", { name: "Fournisseurs configurés" });
    expect(within(list).getByRole("button", { name: /Qwen 35B/ })).toHaveTextContent(
      "Le serveur ne répond pas à cette adresse.",
    );
  });

  it("models: admins only, hidden, show or hide all, added by hand", async () => {
    const sent = providersBackend();
    renderAppAt("/admin/providers");
    const card = await detail("Qwen 35B");
    const visibility = await within(card).findByLabelText("Visibilité de Qwen3.6-35B-A3B");
    fireEvent.change(visibility, { target: { value: "admins" } });
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({ method: "PUT", body: { model_id: "Qwen3.6-35B-A3B", visibility: "admins" } }),
    );
    fireEvent.click(within(card).getByRole("button", { name: "Tout masquer" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ method: "PUT all", body: { action: "hide" } }));
    expect(await within(card).findByText("0/1 affichés")).toBeInTheDocument();
    expect(within(card).getByLabelText("Visibilité de Qwen3.6-35B-A3B")).toHaveValue("hidden");
    fireEvent.click(within(card).getByRole("button", { name: "Tout afficher" }));
    expect(await within(card).findByText("1/1 affichés")).toBeInTheDocument();

    fill(card, "Identifiant du modèle à ajouter", "mon-modele");
    fireEvent.click(within(card).getByRole("button", { name: "Ajouter" }));
    expect(await within(card).findByText("mon-modele")).toBeInTheDocument();
    expect(within(card).getByText("ajouté à la main")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Retirer mon-modele" }));
    await waitFor(() => expect(within(card).queryByText("mon-modele")).not.toBeInTheDocument());
    expect(sent.at(-1)).toEqual({ method: "DELETE manual", body: "mon-modele" });
  });

  it("is reachable from the Administration tabs", async () => {
    providersBackend();
    server.use(http.get("*/api/admin/users", () => HttpResponse.json([])));
    renderAppAt("/admin/users");
    fireEvent.click(await screen.findByRole("link", { name: "Modèles" })); // the section
    fireEvent.click(await screen.findByRole("link", { name: "Fournisseurs" }));
    expect(await screen.findByRole("article", { name: "Qwen 35B" })).toBeInTheDocument();
  });

  it("is refused to a simple user", async () => {
    server.use(http.get("*/api/auth/me", () => HttpResponse.json(ALICE)));
    renderAppAt("/admin/providers");
    expect(
      await screen.findByRole("heading", { name: "Accès réservé aux administrateurs" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ajouter un fournisseur" })).not.toBeInTheDocument();
  });
});
