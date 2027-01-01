import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderAppAt, USER_MENU } from "./render.tsx";
import { INDEX_SETTINGS, server } from "./server.ts";

const NOW = new Date().toISOString();
const workspace = (id: string, name: string) => ({
  id, name, icon: "folder", instructions: null, default_model: null, default_persona_id: null,
  switches: { artifacts: true, visuals: true, cards: true, documents: true, mcp: true },
  allowed_tools: null, tool_modes: {}, conversation_count: 0, created_at: NOW, updated_at: NOW,
});
const REPORT = {
  workspace_id: "wsNouveau001", workspace_name: "Lamas (importé)", workspace_created: true, conversation_id: null,
  conversations: 2, messages: 8, artifacts: 1, attachments: 0, personas: 0, documents: 3, warnings: ["Modèles indisponibles ici : x."],
};

let sent: { workspace: string | null; bytes: number }[] = [];

beforeEach(() => {
  sent = [];
  server.use(
    http.get("*/api/workspaces", () => HttpResponse.json([workspace("wsPerso00001", "Personnel"), workspace("wsTravail001", "Travail")])),
    http.post("*/api/import", async ({ request }) => {
      sent.push({
        workspace: new URL(request.url).searchParams.get("workspace_id"),
        bytes: (await request.arrayBuffer()).byteLength,
      });
      return HttpResponse.json(REPORT, { status: 201 });
    }),
  );
});

const zip = () => new File([new Uint8Array([0x50, 0x4b, 3, 4, 9])], "llamatch-lamas.zip");
const json = () => new File(["{}"], "llamatch-compter.json", { type: "application/json" });

const choose = async (...files: File[]) => {
  await screen.findByRole("option", { name: "Travail" });
  await userEvent.upload(screen.getByLabelText("Choisir des fichiers", { selector: "input" }), files);
};

describe("« Importer » (step 66)", () => {
  it("says the documents are being indexed only where they are (U45)", async () => {
    let engine = "none";
    const asked: unknown[] = [];
    server.use(
      http.get("*/api/workspaces/:id/documents/settings", ({ params }) => {
        asked.push(params.id);
        return HttpResponse.json({ ...INDEX_SETTINGS, engine });
      }),
    );
    const { unmount } = renderAppAt("/import");
    await choose(zip());
    expect(await screen.findByText(/choisis un modèle d'embeddings/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ouvrir les réglages" })).toHaveAttribute("href", "/w/wsNouveau001/settings");
    expect(screen.queryByText(/en cours d'indexation/)).not.toBeInTheDocument();
    expect(asked).toEqual(["wsNouveau001"]);
    unmount();

    engine = "local";
    renderAppAt("/import");
    await choose(zip());
    expect(await screen.findByText(/en cours d'indexation/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ouvrir les réglages" })).not.toBeInTheDocument();
  });

  it("is reached from the settings and reports what a ZIP brought", async () => {
    renderAppAt("/");
    await userEvent.click(await screen.findByRole("button", { name: USER_MENU }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Paramètres" }));
    await userEvent.click(await screen.findByRole("link", { name: "Importer" }));
    expect(await screen.findByRole("heading", { name: "Importer" })).toBeInTheDocument();
    await choose(zip());
    const card = await screen.findByText("« llamatch-lamas.zip » est importé");
    const item = card.closest("li")!;
    expect(item).toHaveTextContent("Dans un nouveau workspace : Lamas (importé)");
    const counts = within(within(item).getByRole("list", { name: "Contenu importé" })).getAllByRole("listitem");
    expect(counts.map((c) => c.textContent)).toEqual(["2 conversations", "8 messages", "1 artefact", "3 documents"]);
    expect(item).toHaveTextContent("Modèles indisponibles ici : x.");
    expect(within(item).getByRole("link", { name: "Ouvrir le workspace" })).toHaveAttribute("href", "/w/wsNouveau001");
    expect(sent).toEqual([{ workspace: null, bytes: 5 }]); // a new workspace
  });

  it("opens the new workspace even when the link is clicked at once (step 71)", async () => {
    server.use(
      http.get("*/api/workspaces", async () => {
        const known = [workspace("wsPerso00001", "Personnel"), workspace("wsTravail001", "Travail")];
        if (!sent.length) return HttpResponse.json(known);
        await delay(150);
        return HttpResponse.json([...known, workspace("wsNouveau001", "Lamas (importé)")]);
      }),
    );
    renderAppAt("/import");
    await choose(zip());
    fireEvent.click(await screen.findByRole("link", { name: "Ouvrir le workspace" }));
    expect(await screen.findByRole("button", { name: "Workspace : Lamas (importé)" })).toBeInTheDocument();
  });

  it("puts a dropped conversation in the current workspace, or in the chosen one", async () => {
    renderAppAt("/import");
    await screen.findByRole("option", { name: "Travail" }); // the workspaces are known
    const zone = (await screen.findByText("Dépose tes fichiers ici")).parentElement!;
    fireEvent.drop(zone, { dataTransfer: { files: [json()], types: ["Files"] } });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].workspace).toBe("wsPerso00001");
    await userEvent.selectOptions(await screen.findByLabelText("Workspace de destination"), "Travail");
    await choose(json(), zip());
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.slice(1).map((s) => s.workspace)).toEqual(["wsTravail001", "wsTravail001"]);
  });

  it("says why a file is refused, and goes on with the next one", async () => {
    server.use(
      http.post("*/api/import", () => HttpResponse.json({ detail: "Archive refusée." }, { status: 422 }), { once: true }),
    );
    renderAppAt("/import");
    await choose(zip(), json());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("« llamatch-lamas.zip » n'a pas été importé");
    expect(alert).toHaveTextContent("Archive refusée.");
    expect(await screen.findByText("« llamatch-compter.json » est importé")).toBeInTheDocument();
  });
});

describe("exporting a workspace", () => {
  it("downloads its ZIP from the settings", async () => {
    const names: string[] = [];
    const create = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: () => undefined }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    server.use(
      http.get("*/api/workspaces/wsTravail001/export", () =>
        HttpResponse.arrayBuffer(new ArrayBuffer(4), {
          headers: { "Content-Disposition": 'attachment; filename="llamatch-travail.zip"' },
        }),
      ),
    );
    renderAppAt("/w/wsTravail001/settings");
    await userEvent.click(await screen.findByRole("button", { name: "Exporter en ZIP" }));
    expect(await screen.findByText("Workspace exporté")).toBeInTheDocument();
    expect(names).toEqual(["llamatch-travail.zip"]);
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
