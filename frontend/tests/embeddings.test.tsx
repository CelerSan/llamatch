/** Administration > Embeddings: models to download, servers; then the choice in a workspace. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import type { Embeddings } from "../src/api/embeddings.ts";
import { renderAppAt } from "./render.tsx";
import { INDEX_SETTINGS, PERSONAL, server } from "./server.ts";

const MODEL = {
  size: 487_351_948,
  languages: "multi" as const,
  license: "MIT",
  page: "https://huggingface.co/BAAI/bge-m3",
  installed: false,
  included: false,
  downloading: false,
  progress: 0,
  error: null,
  workspaces: 0,
};

let page: Embeddings;
let calls: string[];

beforeEach(() => {
  calls = [];
  page = {
    can_run: true,
    models: [
      { ...MODEL, name: "multilingual-e5-small", installed: true, included: true, workspaces: 2 },
      { ...MODEL, name: "bge-m3" },
      { ...MODEL, name: "all-MiniLM-L6-v2", installed: true, languages: "en" },
    ],
    servers: [],
  };
  server.use(
    http.get("*/api/admin/embeddings", () => HttpResponse.json(page)),
    http.all("*/api/admin/embeddings/models/*", ({ request }) => {
      calls.push(`${request.method} ${new URL(request.url).pathname.split("/models/")[1]}`);
      return new HttpResponse(null, { status: request.method === "POST" ? 202 : 204 });
    }),
  );
});

const rowOf = (name: string) =>
  within(screen.getByRole("list", { name: "Modèles sur cette machine" }))
    .getByText(name)
    .closest("li")!;

describe("models", () => {
  it("are listed; the one of the image cannot be removed", async () => {
    renderAppAt("/admin/embeddings");
    await screen.findByRole("heading", { name: "Modèles sur cette machine" });
    const included = rowOf("multilingual-e5-small");
    expect(included).toHaveTextContent("Inclus");
    expect(included).toHaveTextContent("Utilisé par 2 workspaces");
    expect(within(included).queryByRole("button")).not.toBeInTheDocument();
    expect(rowOf("bge-m3")).toHaveTextContent("multilingue");
    expect(rowOf("all-MiniLM-L6-v2")).toHaveTextContent("anglais seulement");
  });

  it("are downloaded on a click, with the progress and a way to stop", async () => {
    const user = userEvent.setup();
    renderAppAt("/admin/embeddings");
    const button = await screen.findByRole("button", { name: "Télécharger « bge-m3 »" });
    expect(calls).toEqual([]);
    page.models[1] = { ...page.models[1], downloading: true, progress: 0.42 };
    await user.click(button);
    expect(calls).toEqual(["POST bge-m3/download"]);
    const bar = await screen.findByRole("progressbar", { name: "Téléchargement de « bge-m3 »" });
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    await user.click(screen.getByRole("button", { name: "Arrêter (42 %)" }));
    await waitFor(() => expect(calls).toContain("DELETE bge-m3/download"));
  });

  it("are removed after a confirmation", async () => {
    const user = userEvent.setup();
    renderAppAt("/admin/embeddings");
    await user.click(await screen.findByRole("button", { name: "Supprimer « all-MiniLM-L6-v2 »" }));
    expect(calls).toEqual([]);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(calls).toEqual(["DELETE all-MiniLM-L6-v2"]));
  });

  it("says why one failed, and why none can be used", async () => {
    page.can_run = false;
    page.models[1].error = "Le téléchargement a échoué.";
    renderAppAt("/admin/embeddings");
    expect(await screen.findByText("Le téléchargement a échoué.")).toBeInTheDocument();
    expect(screen.getByText(/construite sans moteur local/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Télécharger « bge-m3 »" })).toBeDisabled();
  });
});

describe("servers", () => {
  it("are added once they have been tried", async () => {
    const sent: unknown[] = [];
    let answer: () => Response = () =>
      HttpResponse.json({ detail: "Serveur injoignable." }, { status: 422 });
    server.use(
      http.post("*/api/admin/embeddings/servers", async ({ request }) => {
        sent.push(await request.json());
        return answer();
      }),
    );
    const user = userEvent.setup();
    renderAppAt("/admin/embeddings");
    await user.click(await screen.findByRole("button", { name: "Ajouter un serveur" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Nom/), "Ollama");
    await user.type(within(dialog).getByLabelText(/^Adresse/), "http://localhost:11434/v1");
    await user.type(within(dialog).getByLabelText(/^Modèle d'embeddings/), "bge-m3");
    const save = within(dialog).getByRole("button", { name: "Tester et enregistrer" });
    await user.click(save);
    expect(await within(dialog).findByText("Serveur injoignable.")).toBeInTheDocument();

    const added = { id: 1, name: "Ollama", base_url: "http://localhost:11434/v1", model: "bge-m3" };
    page.servers = [{ ...added, api_key_last4: null, workspaces: 0 }];
    answer = () => HttpResponse.json(page.servers[0], { status: 201 });
    await user.click(save);
    expect(await screen.findByText("Ollama")).toBeInTheDocument();
    expect(sent[1]).toEqual({ name: "Ollama", base_url: added.base_url, model: "bge-m3" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("in the settings of a workspace", () => {
  it("offers what was added, and sends the choice", async () => {
    const sent: Record<string, unknown>[] = [];
    const offered = {
      ...INDEX_SETTINGS,
      local_models: ["bge-m3"],
      servers: [{ id: 7, name: "Ollama", model: "nomic" }],
    };
    server.use(
      http.get("*/api/workspaces/:id/documents", () => HttpResponse.json([])),
      http.get("*/api/workspaces/:id/documents/settings", () => HttpResponse.json(offered)),
      http.put("*/api/workspaces/:id/documents/settings", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        sent.push(body);
        return HttpResponse.json({ ...offered, ...body });
      }),
    );
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/settings`);
    // Drawn again once loaded, and once saved: looked for each time.
    const region = () => screen.getByRole("region", { name: "Documents" });
    const field = () => within(region()).getByLabelText(/^Modèle d'embeddings/);
    const choose = async (name: string) => {
      await waitFor(() => expect(field()).toBeEnabled());
      await user.selectOptions(field(), name);
      await user.click(within(region()).getByRole("button", { name: "Enregistrer" }));
    };
    await choose("Local : bge-m3");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ engine: "local", model: "bge-m3", server_id: null });
    await choose("Serveur Ollama : nomic");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ engine: "api", model: null, server_id: 7 });
    await waitFor(() => expect(field()).toHaveDisplayValue("Serveur Ollama : nomic"));
  });
});
