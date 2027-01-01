/** Step 44: documents of a workspace — files, folders, web pages. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { WorkspaceDocument } from "../src/api/documents.ts";
import { readFolder } from "../src/documents/folder.ts";
import { renderAppAt } from "./render.tsx";
import { INDEX_SETTINGS, PERSONAL, server } from "./server.ts";

const NOW = "2026-12-31T10:00:00Z";
const DOC: WorkspaceDocument = {
  id: "ContratContr",
  name: "contrat.pdf",
  path: null,
  url: null,
  mime_type: "application/pdf",
  size: 2048,
  status: "done",
  error: null,
  chars: 1234,
  passages: 2,
  indexed: 2,
  created_at: NOW,
  updated_at: NOW,
};
const PAGE: WorkspaceDocument = {
  ...DOC,
  id: "LamasLamasLa",
  name: "Les lamas du Pérou",
  url: "https://exemple.fr/article",
  mime_type: "text/html",
};

function backend(documents: WorkspaceDocument[] = []) {
  const state = {
    documents,
    sent: [] as { filename: string; path: string | null }[],
    pages: [] as string[],
    refreshed: [] as string[],
    lists: 0,
  };
  server.use(
    http.get("*/api/workspaces/:id/documents", () => {
      state.lists += 1;
      const now = state.documents;
      // Read by the time of the next request.
      state.documents = now.map((d) => (d.status === "pending" ? { ...d, status: "done" as const } : d));
      return HttpResponse.json(now);
    }),
    http.post("*/api/workspaces/:id/documents", async ({ request }) => {
      const body = (await request.json()) as { filename: string; path: string | null };
      if (body.filename === "double.txt")
        return HttpResponse.json({ detail: "Déjà là." }, { status: 409 });
      if (body.filename === "refus.txt")
        return HttpResponse.json({ detail: "Le fichier est vide." }, { status: 422 });
      state.sent.push({ filename: body.filename, path: body.path });
      const made = { ...DOC, id: body.filename, name: body.filename, status: "pending" as const };
      state.documents = [made, ...state.documents];
      return HttpResponse.json(made, { status: 201 });
    }),
    http.post("*/api/workspaces/:id/documents/page", async ({ request }) => {
      const { url } = (await request.json()) as { url: string };
      if (!url.includes(".")) return HttpResponse.json({ detail: "Adresse invalide." }, { status: 422 });
      state.pages.push(url);
      state.documents = [{ ...PAGE, status: "pending" }, ...state.documents];
      return HttpResponse.json(PAGE, { status: 201 });
    }),
    http.get("*/api/documents/:id/text", () =>
      HttpResponse.json({ text: "Article premier : le lama.", truncated: false }),
    ),
    http.post("*/api/documents/:id/refresh", ({ params }) => {
      state.refreshed.push(String(params.id));
      return HttpResponse.json({ ...PAGE, status: "pending" });
    }),
    http.delete("*/api/documents/:id", ({ params }) => {
      state.documents = state.documents.filter((d) => d.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return state;
}

const open = () => renderAppAt(`/w/${PERSONAL.id}/documents`);
const file = (name: string, content = "x") => new File([content], name);

function inFolder(path: string, size = 10) {
  const made = new File(["x"], path.split("/").pop()!);
  Object.defineProperty(made, "webkitRelativePath", { value: path });
  Object.defineProperty(made, "size", { value: size });
  return made;
}

describe("documents page", () => {
  it("is reached from the sidebar, and sends files", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}`);
    await user.click(await screen.findByRole("link", { name: "Documents" }));
    expect(await screen.findByText(/Aucun document pour l'instant/)).toBeInTheDocument();
    await user.upload(screen.getByTestId("files-input"), [
      file("a.txt"),
      file("double.txt"),
      file("refus.txt"),
    ]);
    expect(await screen.findByText("1 fichier ajouté · 1 fichier déjà présent, ignoré")).toBeInTheDocument();
    expect(screen.getByText(/Le fichier est vide/)).toBeInTheDocument();
    expect(state.sent).toEqual([{ filename: "a.txt", path: null }]);
    // Read in the background: the list follows by itself.
    expect(await screen.findByText("Traité", undefined, { timeout: 3000 })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Masquer" }));
    expect(screen.queryByText(/1 fichier ajouté/)).not.toBeInTheDocument();
  });

  it("accepts dropped files", async () => {
    const state = backend();
    open();
    const target = await screen.findByText(/Aucun document pour l'instant/);
    fireEvent.drop(target, { dataTransfer: { types: ["Files"], files: [file("depose.txt")] } });
    await waitFor(() => expect(state.sent).toHaveLength(1));
  });

  it("imports only the ticked types of a folder", async () => {
    const state = backend();
    const user = userEvent.setup();
    open();
    await screen.findByText(/Aucun document pour l'instant/);
    fireEvent.change(screen.getByTestId("folder-input"), {
      target: {
        files: [
          inFolder("Projet/a.pdf"),
          inFolder("Projet/notes/b.md"),
          inFolder("Projet/src/c.py"),
          inFolder("Projet/photo.png"),
          inFolder("Projet/.git/config.txt"),
          inFolder("Projet/enorme.pdf", 11 * 1024 * 1024),
        ],
      },
    });
    const dialog = await screen.findByRole("dialog", { name: "Importer le dossier « Projet »" });
    expect(within(dialog).getByText(/3 fichiers lisibles trouvés/)).toBeInTheDocument();
    expect(within(dialog).getByText(/1 fichier dépasse 10 Mo/)).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: /\.py/ })).not.toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: /\.pdf/ }));
    await user.click(within(dialog).getByRole("button", { name: "Importer 1 fichier" }));
    await waitFor(() => expect(state.sent).toEqual([{ filename: "b.md", path: "Projet/notes/b.md" }]));
  });

  it("adds a web page", async () => {
    const state = backend();
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Ajouter une page web" }));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText("Adresse de la page");
    await user.type(field, "rien{Enter}");
    expect(await within(dialog).findByText("Adresse invalide.")).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "https://exemple.fr/article{Enter}");
    await waitFor(() => expect(state.pages).toEqual(["https://exemple.fr/article"]));
    expect(await screen.findByText("Les lamas du Pérou")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the text, refreshes a page, deletes, and is accessible", async () => {
    const failed = { ...DOC, id: "scan", name: "scan.pdf", status: "error" as const, error: "PDF scanné." };
    const state = backend([DOC, { ...PAGE, error: "Site en panne." }, failed]);
    const user = userEvent.setup();
    const { container } = open();
    await user.click(await screen.findByRole("button", { name: "Voir le texte de « contrat.pdf »" }));
    expect(await screen.findByText("Article premier : le lama.")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByText("PDF scanné.")).toBeInTheDocument();
    expect(screen.getByText("Dernière actualisation impossible : Site en panne.")).toBeInTheDocument();
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Rafraîchir « Les lamas du Pérou »" }));
    await waitFor(() => expect(state.refreshed).toEqual([PAGE.id]));
    await user.click(screen.getByRole("button", { name: "Supprimer « contrat.pdf »" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(screen.queryByText("contrat.pdf")).not.toBeInTheDocument());
  });
});

it("sorts a folder: the usual types first", () => {
  const content = readFolder([inFolder("P/z.py"), inFolder("P/a.txt"), inFolder("P/b.PDF")]);
  expect(content.byExtension.map(([extension]) => extension)).toEqual([".pdf", ".txt", ".py"]);
});

describe("indexing (step 45)", () => {
  it("shows the passages, the progress, and tries again", async () => {
    const retried: string[] = [];
    backend([
      DOC,
      { ...DOC, id: "encours", name: "long.txt", status: "error", error: "Serveur éteint.", passages: 0 },
    ]);
    server.use(
      http.post("*/api/documents/:id/retry", ({ params }) => {
        retried.push(String(params.id));
        return HttpResponse.json({ ...DOC, status: "pending" });
      }),
    );
    const user = userEvent.setup();
    open();
    expect(await screen.findByText(/· 2 passages$/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Réessayer « long.txt »" }));
    await waitFor(() => expect(retried).toEqual(["encours"]));
  });

  it("says how far a long document is", async () => {
    server.use(
      http.get("*/api/workspaces/:id/documents", () =>
        HttpResponse.json([{ ...DOC, status: "pending", passages: 42, indexed: 16 }]),
      ),
    );
    open();
    expect(await screen.findByText("Indexation : 16 sur 42")).toBeInTheDocument();
  });

  it("warns when no embedding model is chosen", async () => {
    backend();
    server.use(
      http.get("*/api/workspaces/:id/documents/settings", () =>
        HttpResponse.json({ ...INDEX_SETTINGS, engine: "none" }),
      ),
    );
    open();
    expect(await screen.findByText(/ne sont pas indexés/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ouvrir les réglages" })).toHaveAttribute(
      "href",
      `/w/${PERSONAL.id}/settings`,
    );
  });

  it("is set in the workspace settings, with the reason when the model does not work", async () => {
    const saved: unknown[] = [];
    backend([DOC]);
    server.use(
      http.put("*/api/workspaces/:id/documents/settings", async ({ request }) => {
        const body = (await request.json()) as { provider_id: number | null };
        saved.push(body);
        return body.provider_id === 3
          ? HttpResponse.json({ detail: "Pas d'embeddings ici." }, { status: 422 })
          : HttpResponse.json({ ...INDEX_SETTINGS, ...body });
      }),
    );
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/settings`);
    const engine = await screen.findByLabelText("Modèle d'embeddings");
    const card = screen.getByRole("region", { name: "Documents" });
    await waitFor(() => expect(engine).toBeEnabled());
    expect(engine).toHaveDisplayValue("Local : multilingual-e5-small (recommandé)");
    await user.selectOptions(engine, "fake-echo");
    expect(await within(card).findByText(/1 document sera réindexé/)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Enregistrer" }));
    expect(await within(card).findByText("Pas d'embeddings ici.")).toBeInTheDocument();

    await user.selectOptions(engine, "local");
    const size = within(card).getByLabelText("Taille des passages");
    await user.clear(size);
    await user.type(size, "100");
    expect(within(card).getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await user.clear(size);
    await user.type(size, "800");
    await user.click(within(card).getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Réglages des documents enregistrés")).toBeInTheDocument();
    expect(saved[1]).toEqual({
      engine: "local",
      provider_id: null,
      server_id: null,
      model: null,
      chunk_size: 800,
      chunk_overlap: 150,
      results: 6,
      min_score: 0.25,
      use: "auto",
    });
  });
});

describe("searching (step 46)", () => {
  const TEXT = "🦙 Article 1 : le loyer.\nArticle 2 : le préavis est de 23 jours.\nFin.";
  const FOUND = {
    document_id: DOC.id,
    name: "contrat.pdf",
    url: null,
    page: 2,
    heading: "Contrat > Résiliation",
    text: "Article 2 : le préavis est de 23 jours.",
    start: 24, // the emoji is one character for the server
    score: 0.874,
  };

  it("shows the passages with their score, then opens one highlighted in its document", async () => {
    backend([DOC]);
    const asked: unknown[] = [];
    server.use(
      http.post("*/api/workspaces/:id/documents/search", async ({ request }) => {
        asked.push(await request.json());
        return HttpResponse.json([FOUND]);
      }),
      http.get("*/api/documents/:id/text", ({ request }) => {
        expect(new URL(request.url).searchParams.get("around")).toBe("24");
        return HttpResponse.json({ text: TEXT, truncated: false, start: 0 });
      }),
    );
    const user = userEvent.setup();
    open();
    await user.type(await screen.findByRole("searchbox"), "quel préavis ?{Enter}");
    const list = await screen.findByRole("list", { name: "Passages trouvés" });
    expect(asked).toEqual([{ question: "quel préavis ?" }]);
    expect(list).toHaveTextContent("contrat.pdfPage 2 · Contrat > RésiliationScore : 87");
    await user.click(within(list).getByRole("button"));
    const dialog = await screen.findByRole("dialog", { name: "contrat.pdf" });
    const mark = await within(dialog).findByText(FOUND.text);
    expect(mark.tagName).toBe("MARK");
  });

  it("says when nothing is close enough, or when the model does not answer", async () => {
    backend([DOC]);
    let answer = () => HttpResponse.json<object>([]);
    server.use(http.post("*/api/workspaces/:id/documents/search", () => answer()));
    const user = userEvent.setup();
    open();
    await user.type(await screen.findByRole("searchbox"), "zèbre{Enter}");
    expect(await screen.findByText(/Aucun passage assez proche/)).toBeInTheDocument();
    answer = () => HttpResponse.json({ detail: "Serveur éteint." }, { status: 502 });
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Serveur éteint.")).toBeInTheDocument();
  });

  it("a document that is not indexed is not « Traité » (U43)", async () => {
    backend([DOC, { ...DOC, id: "sansPassages", name: "brut.txt", passages: 0, indexed: 0 }]);
    const { unmount } = renderAppAt(`/w/${PERSONAL.id}/documents`);
    const row = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement;
    expect(within(await row("contrat.pdf")).getByText("Traité")).toBeInTheDocument();
    expect(within(await row("brut.txt")).getByText("Non indexé")).toBeInTheDocument();
    expect(within(await row("brut.txt")).queryByText("Traité")).not.toBeInTheDocument();
    unmount();

    // No embedding model any more: none of them is found by a search.
    server.use(
      http.get("*/api/workspaces/:id/documents/settings", () =>
        HttpResponse.json({ ...INDEX_SETTINGS, engine: "none" }),
      ),
    );
    renderAppAt(`/w/${PERSONAL.id}/documents`);
    await waitFor(() => expect(screen.getAllByText("Non indexé")).toHaveLength(2));
  });

  it("is not offered without any indexed document", async () => {
    backend([{ ...DOC, passages: 0, indexed: 0 }]);
    open();
    expect(await screen.findByText(DOC.name)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });
});
