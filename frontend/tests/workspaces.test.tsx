/** Step 41: workspaces in the interface — switching, address, settings, moving. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import type { ConversationSummary } from "../src/api/conversations.ts";
import type { Workspace, WorkspaceChanges } from "../src/api/workspaces.ts";
import { renderAppAt, PLUS } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const NOW = new Date().toISOString();
const CODE: Workspace = {
  ...PERSONAL,
  id: "CodeCodeCode",
  name: "Code",
  icon: "code",
  default_model: { provider_id: 2, model: "Qwen3.6-35B-A3B" },
};

function chat(id: string, title: string, workspace: Workspace): ConversationSummary {
  return { id, title, workspace_id: workspace.id, created_at: NOW, updated_at: NOW };
}

/** A small server keeping workspaces and conversations. */
function backend({ workspaces = [PERSONAL, CODE] } = {}) {
  const state = {
    workspaces,
    conversations: [chat("aaa", "Recette de crêpes", PERSONAL), chat("bbb", "Tri en Python", CODE)],
    patches: [] as { id: string; changes: WorkspaceChanges }[],
    moves: [] as { id: string; workspace_id: string }[],
    created: [] as unknown[],
    deleted: [] as string[],
  };
  const detail = (c: ConversationSummary) => ({
    ...c,
    current_leaf_id: null,
    last_provider_id: null,
    last_model: null,
    messages: [],
  });
  server.use(
    http.get("*/api/workspaces", () => HttpResponse.json(state.workspaces)),
    http.post("*/api/workspaces", async ({ request }) => {
      const body = (await request.json()) as { name: string; icon: string };
      const made: Workspace = { ...PERSONAL, ...body, id: "NouveauNouve" };
      state.workspaces = [...state.workspaces, made];
      return HttpResponse.json(made, { status: 201 });
    }),
    http.patch("*/api/workspaces/:id", async ({ params, request }) => {
      const changes = (await request.json()) as WorkspaceChanges;
      const old = state.workspaces.find((w) => w.id === params.id)!;
      const modes = Object.entries({ ...old.tool_modes, ...changes.tool_modes });
      const saved = {
        ...old,
        ...changes,
        switches: { ...old.switches, ...changes.switches },
        tool_modes: Object.fromEntries(modes.filter(([, mode]) => mode !== null)),
      } as Workspace;
      state.patches.push({ id: old.id, changes });
      state.workspaces = state.workspaces.map((w) => (w.id === old.id ? saved : w));
      return HttpResponse.json(saved);
    }),
    http.delete("*/api/workspaces/:id", ({ params, request }) => {
      if (new URL(request.url).searchParams.get("confirm") !== "true")
        return HttpResponse.json({ detail: "Confirme." }, { status: 409 });
      state.deleted.push(String(params.id));
      state.workspaces = state.workspaces.filter((w) => w.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get("*/api/conversations", () => HttpResponse.json(state.conversations)),
    http.post("*/api/conversations", async ({ request }) => {
      state.created.push(await request.json());
      return HttpResponse.json({ detail: "Arrêt du test." }, { status: 500 });
    }),
    http.get("*/api/conversations/:id", ({ params }) => {
      const found = state.conversations.find((c) => c.id === params.id);
      return found
        ? HttpResponse.json(detail(found))
        : HttpResponse.json({ detail: "Conversation introuvable." }, { status: 404 });
    }),
    http.patch("*/api/conversations/:id", async ({ params, request }) => {
      const { workspace_id } = (await request.json()) as { workspace_id: string };
      state.moves.push({ id: String(params.id), workspace_id });
      state.conversations = state.conversations.map((c) =>
        c.id === params.id ? { ...c, workspace_id } : c,
      );
      return HttpResponse.json(detail(state.conversations.find((c) => c.id === params.id)!));
    }),
  );
  return state;
}

const address = () => screen.getByTestId("location").textContent;
const list = () => screen.getByRole("navigation", { name: "Conversations" });
const titles = () => within(list()).queryAllByRole("link").map((l) => l.textContent);
type User = ReturnType<typeof userEvent.setup>;

async function choose(user: User, current: string, entry: string) {
  await user.click(await screen.findByRole("button", { name: `Workspace : ${current}` }));
  const menu = await screen.findByRole("menu");
  await user.click(within(menu).getByText(entry));
}

afterEach(() => window.localStorage.clear());

describe("switching", () => {
  it("changes the list of conversations and the address, and is remembered", async () => {
    const user = userEvent.setup();
    backend();
    const { unmount } = renderAppAt("/");
    await waitFor(() => expect(address()).toBe(`/w/${PERSONAL.id}`));
    await waitFor(() => expect(titles()).toEqual(["Recette de crêpes"]));

    await choose(user, "Personnel", "Code");
    await waitFor(() => expect(titles()).toEqual(["Tri en Python"]));
    expect(address()).toBe(`/w/${CODE.id}`);
    expect(screen.getByRole("link", { name: "Nouvelle conversation" })).toHaveAttribute(
      "href",
      `/w/${CODE.id}`,
    );
    unmount();

    renderAppAt("/");
    await waitFor(() => expect(address()).toBe(`/w/${CODE.id}`));
    await waitFor(() => expect(titles()).toEqual(["Tri en Python"]));
  });

  it("the menu ticks the active workspace", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt(`/w/${CODE.id}`);
    await user.click(await screen.findByRole("button", { name: "Workspace : Code" }));
    expect(await screen.findByRole("menuitemradio", { name: "Code" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Personnel" })).not.toBeChecked();
  });

  it("an old or wrong address goes to the conversation's own workspace", async () => {
    backend();
    const first = renderAppAt("/c/bbb");
    await waitFor(() => expect(address()).toBe(`/w/${CODE.id}/c/bbb`));
    await waitFor(() => expect(titles()).toEqual(["Tri en Python"]));
    first.unmount();
    renderAppAt(`/w/${PERSONAL.id}/c/bbb`);
    await waitFor(() => expect(address()).toBe(`/w/${CODE.id}/c/bbb`));
  });

  it("an unknown workspace leads home", async () => {
    backend();
    renderAppAt("/w/inconnu");
    await waitFor(() => expect(address()).toBe(`/w/${PERSONAL.id}`));
  });

  it("the search finds every conversation and says its workspace", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/");
    await screen.findByTestId("splash");
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: "Tri en Python Code" }));
    await waitFor(() => expect(address()).toBe(`/w/${CODE.id}/c/bbb`));
  });
});

describe("a new conversation", () => {
  it("uses the default model and switches of its workspace, and is created in it", async () => {
    const user = userEvent.setup();
    // The last model used in this browser does not win over the workspace's.
    window.localStorage.setItem("llamatch.last-model", "3::fake-slow");
    const quiet = { ...CODE, switches: { ...CODE.switches, visuals: false } };
    const state = backend({ workspaces: [PERSONAL, quiet] });
    renderAppAt("/");
    await screen.findByRole("button", { name: /^Modèle : fake-slow/ });

    await choose(user, "Personnel", "Code");
    await screen.findByRole("button", { name: /^Modèle : Qwen3\.6-35B-A3B/ });
    await user.click(screen.getByRole("button", { name: PLUS }));
    expect(await screen.findByRole("switch", { name: "Visuels" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Artefacts" })).toBeChecked();
    await user.keyboard("{Escape}");

    await user.type(screen.getByRole("textbox", { name: "Message" }), "Additionner ?{Enter}");
    await waitFor(() =>
      expect(state.created).toEqual([
        { title: "Additionner ?", auto_title: true, workspace_id: CODE.id },
      ]),
    );
  });

  it("falls back when the default model is no longer available", async () => {
    const gone = { ...CODE, default_model: { provider_id: 9, model: "disparu" } };
    backend({ workspaces: [PERSONAL, gone] });
    renderAppAt(`/w/${CODE.id}`);
    expect(await screen.findByRole("button", { name: /^Modèle : fake-echo/ })).toBeInTheDocument();
  });
});

describe("moving a conversation", () => {
  it("from the … menu: it leaves the list, and its open page follows it", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt(`/w/${PERSONAL.id}/c/aaa`);
    await user.click(
      await screen.findByRole("button", { name: "Actions pour « Recette de crêpes »" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Déplacer vers un workspace…" }));
    const dialog = await screen.findByRole("dialog", { name: "Déplacer la conversation" });
    expect(within(dialog).queryByRole("button", { name: "Personnel" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Code" }));

    await waitFor(() => expect(state.moves).toEqual([{ id: "aaa", workspace_id: CODE.id }]));
    expect(await screen.findByText("Conversation déplacée dans « Code »")).toBeInTheDocument();
    await waitFor(() => expect(address()).toBe(`/w/${CODE.id}/c/aaa`));
    expect(titles().sort()).toEqual(["Recette de crêpes", "Tri en Python"]);
  });

  it("a conversation that is not open just leaves the list", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/");
    await user.click(
      await screen.findByRole("button", { name: "Actions pour « Recette de crêpes »" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Déplacer vers un workspace…" }));
    await user.click(await screen.findByRole("button", { name: "Code" }));
    await waitFor(() => expect(titles()).toEqual([]));
    expect(address()).toBe(`/w/${PERSONAL.id}`);
  });

  it("is not offered with a single workspace", async () => {
    const user = userEvent.setup();
    backend({ workspaces: [PERSONAL] });
    renderAppAt("/");
    await user.click(
      await screen.findByRole("button", { name: "Actions pour « Recette de crêpes »" }),
    );
    await screen.findByRole("menuitem", { name: "Renommer" });
    expect(screen.queryByRole("menuitem", { name: /Déplacer/ })).not.toBeInTheDocument();
  });
});

describe("creating and setting", () => {
  it("a new workspace opens its settings, saved together", async () => {
    const user = userEvent.setup();
    const state = backend({ workspaces: [PERSONAL] });
    renderAppAt("/");
    await choose(user, "Personnel", "Nouveau workspace");
    const dialog = await screen.findByRole("dialog", { name: "Nouveau workspace" });
    await user.type(within(dialog).getByRole("textbox", { name: "Nom" }), "Cuisine");
    await user.click(within(dialog).getByRole("radio", { name: "Livre" }));
    await user.click(within(dialog).getByRole("button", { name: "Créer" }));
    await waitFor(() => expect(address()).toBe("/w/NouveauNouve/settings"));
    expect(await screen.findByRole("button", { name: "Workspace : Cuisine" })).toBeInTheDocument();
    expect(state.workspaces[1].icon).toBe("book-open");

    const general = screen.getByRole("region", { name: "Général" });
    const save = within(general).getByRole("button", { name: "Enregistrer" });
    expect(save).toBeDisabled();
    const name = screen.getByRole("textbox", { name: "Nom" });
    await user.clear(name);
    await user.type(name, "Recettes");
    await user.type(
      screen.getByRole("textbox", { name: "Instructions partagées" }),
      "Réponds en rimes.",
    );
    const model = screen.getByRole("combobox", { name: "Modèle par défaut" });
    await within(model).findByRole("option", { name: "Qwen3.6-35B-A3B" });
    await user.selectOptions(model, "Qwen3.6-35B-A3B");
    await user.click(save);
    expect(await screen.findByText("Workspace enregistré")).toBeInTheDocument();
    expect(state.patches).toEqual([
      {
        id: "NouveauNouve",
        changes: {
          name: "Recettes",
          instructions: "Réponds en rimes.",
          default_model: { provider_id: 2, model: "Qwen3.6-35B-A3B" },
        },
      },
    ]);
    expect(screen.getByRole("button", { name: "Workspace : Recettes" })).toBeInTheDocument();
    expect(save).toBeDisabled();
  });

  it("keeps a default model that is unavailable when something else is saved", async () => {
    const user = userEvent.setup();
    const gone = { ...CODE, default_model: { provider_id: 9, model: "disparu" } };
    const state = backend({ workspaces: [PERSONAL, gone] });
    renderAppAt(`/w/${CODE.id}/settings`);
    expect(await screen.findByRole("option", { name: "disparu (indisponible)" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Fusée" }));
    const general = screen.getByRole("region", { name: "Général" });
    await user.click(within(general).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(state.patches).toEqual([{ id: CODE.id, changes: { icon: "rocket" } }]));
  });

  it("switches and tool modes are saved at once", async () => {
    const user = userEvent.setup();
    const state = backend();
    server.use(
      http.get("*/api/mcp/available", () => HttpResponse.json({ available: true })),
      http.get("*/api/tools", () =>
        HttpResponse.json([
          { name: "calculator", description: "Calcule", category: "demo", group: "Démonstration", label: "calculator", mode: "confirm" },
        ]),
      ),
    );
    renderAppAt(`/w/${CODE.id}/settings`);
    await user.click(await screen.findByRole("switch", { name: "Outils MCP" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Outils MCP" })).not.toBeChecked());
    const mode = await screen.findByRole("combobox", { name: "Autorisation de calculator" });
    expect(mode).toHaveDisplayValue("Réglage général (Sur confirmation)");
    await user.selectOptions(mode, "Automatique");
    await waitFor(() => expect(mode).toBeEnabled());
    expect(mode).toHaveDisplayValue("Automatique");
    await user.selectOptions(mode, "Réglage général (Sur confirmation)");
    await waitFor(() =>
      expect(state.patches.map((p) => p.changes)).toEqual([
        { switches: { mcp: false } },
        { tool_modes: { calculator: "auto" } },
        { tool_modes: { calculator: null } },
      ]),
    );
  });

  /** What the workspace « Code » holds, besides its conversation. */
  function content(documents: number, personas: number) {
    server.use(
      http.get(`*/api/workspaces/${CODE.id}/documents`, () =>
        HttpResponse.json(
          Array.from({ length: documents }, (_, n) => ({
            id: `d${n}`, name: `d${n}.txt`, mime_type: "text/plain", size: 1, chars: 0, passages: 0, indexed: 0,
            status: "done", error: null, url: null, path: null, created_at: NOW, updated_at: NOW,
          })),
        ),
      ),
      http.get("*/api/personas", () =>
        HttpResponse.json([
          ...Array.from({ length: personas }, (_, n) => ({ id: `p${n}`, name: `P${n}`, workspace_id: CODE.id })),
          { id: "everywhere", name: "Partout", workspace_id: null },
        ]),
      ),
    );
  }

  it("deleting tells all that goes, wants the name typed, then goes to another workspace", async () => {
    const user = userEvent.setup();
    const state = backend();
    content(2, 1);
    renderAppAt(`/w/${CODE.id}/settings`);
    await screen.findByRole("link", { name: "Tri en Python" });
    await user.click(screen.getByRole("button", { name: "Supprimer le workspace" }));
    const dialog = await screen.findByRole("dialog", { name: "Supprimer « Code » ?" });
    await waitFor(() =>
      expect(within(dialog).getAllByRole("listitem").map((line) => line.textContent)).toEqual([
        "1 conversation et tous ses messages",
        "2 documents",
        "1 persona réservée à ce workspace",
      ]),
    );
    expect(within(dialog).getByRole("button", { name: "Exporter d'abord" })).toBeEnabled();
    const remove = within(dialog).getByRole("button", { name: "Supprimer" });
    expect(remove).toBeDisabled();
    const name = within(dialog).getByRole("textbox", { name: /écris le nom du workspace : Code/ });
    await user.type(name, "Cod");
    expect(remove).toBeDisabled();
    await user.type(name, "e");
    expect(state.deleted).toEqual([]);
    await user.click(remove);
    await waitFor(() => expect(address()).toBe(`/w/${PERSONAL.id}`));
    expect(state.deleted).toEqual([CODE.id]);
    expect(titles()).toEqual(["Recette de crêpes"]);
  });

  it("an empty workspace is deleted without typing its name", async () => {
    const user = userEvent.setup();
    const state = backend();
    state.conversations = [];
    content(0, 0);
    renderAppAt(`/w/${CODE.id}/settings`);
    await user.click(await screen.findByRole("button", { name: "Supprimer le workspace" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/ne contient ni conversation/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(state.deleted).toEqual([CODE.id]));
  });

  it("what could not be counted is said, and the name still wanted", async () => {
    const user = userEvent.setup();
    backend();
    content(0, 0);
    server.use(http.get(`*/api/workspaces/${CODE.id}/documents`, () => HttpResponse.json({ detail: "x" }, { status: 500 })));
    renderAppAt(`/w/${CODE.id}/settings`);
    await user.click(await screen.findByRole("button", { name: "Supprimer le workspace" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/n'a pas pu être compté/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Supprimer" })).toBeDisabled();
  });

  describe("leaving with changes that are not saved", () => {
    async function change(user: User) {
      renderAppAt(`/w/${CODE.id}/settings`);
      await user.type(await screen.findByRole("textbox", { name: "Instructions partagées" }), "En vers.");
      await user.click(screen.getByRole("link", { name: "Nouvelle conversation" }));
      return screen.findByRole("dialog", { name: "Modifications non enregistrées" });
    }
    const field = () => screen.getByRole("textbox", { name: "Instructions partagées" });

    it("asks; coming back keeps the text", async () => {
      const user = userEvent.setup();
      const state = backend();
      const dialog = await change(user);
      await user.click(within(dialog).getByRole("button", { name: "Revenir à ma saisie" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(address()).toBe(`/w/${CODE.id}/settings`);
      expect(field()).toHaveValue("En vers.");
      expect(state.patches).toEqual([]);
    });

    it("leaves without saving", async () => {
      const user = userEvent.setup();
      const state = backend();
      const dialog = await change(user);
      await user.click(within(dialog).getByRole("button", { name: "Ne pas enregistrer" }));
      await waitFor(() => expect(address()).toBe(`/w/${CODE.id}`));
      expect(state.patches).toEqual([]);
    });

    it("saves, then leaves", async () => {
      const user = userEvent.setup();
      const state = backend();
      const dialog = await change(user);
      await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(address()).toBe(`/w/${CODE.id}`));
      expect(state.patches).toEqual([{ id: CODE.id, changes: { instructions: "En vers." } }]);
    });

    it("stays when saving fails, or cannot be done", async () => {
      const user = userEvent.setup();
      backend();
      server.use(http.patch("*/api/workspaces/:id", () => HttpResponse.json({ detail: "Non." }, { status: 500 })));
      const dialog = await change(user);
      await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(address()).toBe(`/w/${CODE.id}/settings`);
      expect(field()).toHaveValue("En vers.");
      await user.clear(screen.getByRole("textbox", { name: "Nom" }));
      await user.click(screen.getByRole("link", { name: "Nouvelle conversation" }));
      const again = await screen.findByRole("dialog");
      expect(within(again).queryByRole("button", { name: "Enregistrer" })).not.toBeInTheDocument();
    });

    it("nothing is asked without changes; the browser asks before closing the tab with some", async () => {
      const user = userEvent.setup();
      backend();
      const closing = () => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      renderAppAt(`/w/${CODE.id}/settings`);
      await user.type(await screen.findByRole("textbox", { name: "Instructions partagées" }), "x");
      expect(closing()).toBe(true);
      await user.clear(field());
      expect(closing()).toBe(false);
      await user.click(screen.getByRole("link", { name: "Nouvelle conversation" }));
      await waitFor(() => expect(address()).toBe(`/w/${CODE.id}`));
    });
  });

  it("the only workspace cannot be deleted", async () => {
    backend({ workspaces: [PERSONAL] });
    renderAppAt(`/w/${PERSONAL.id}/settings`);
    expect(await screen.findByRole("button", { name: "Supprimer le workspace" })).toBeDisabled();
  });
});

describe("another account on the same page", () => {
  it("sees nothing of the previous one", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt(`/w/${CODE.id}`);
    await screen.findByRole("link", { name: "Tri en Python" });
    await user.click(screen.getByRole("button", { name: /@admin/ }));
    await user.click(screen.getByRole("menuitem", { name: "Se déconnecter" }));
    const username = await screen.findByLabelText("Identifiant");

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const theirs = { ...PERSONAL, id: "AliceAliceAl" };
    server.use(
      http.post("*/api/auth/login", () =>
        HttpResponse.json({ id: "2", username: "alice", display_name: "Alice", email: null, role: "user", must_change_password: false }),
      ),
      http.get("*/api/workspaces", async () => {
        await held;
        return HttpResponse.json([theirs]);
      }),
      http.get("*/api/conversations", async () => {
        await held;
        return HttpResponse.json([]);
      }),
    );
    await user.type(username, "alice");
    await user.type(screen.getByLabelText("Mot de passe"), "mot-de-passe-test");
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    await screen.findByRole("navigation", { name: "Conversations" });
    expect(screen.queryByText("Tri en Python")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Workspace : / })).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(address()).toBe("/w/AliceAliceAl"));
  });
});
