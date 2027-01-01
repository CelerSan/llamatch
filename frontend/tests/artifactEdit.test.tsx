import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditorView } from "@codemirror/view";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { ArtifactDetail, ArtifactSummary } from "../src/api/artifacts.ts";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { foldUnchanged, lineDiff } from "../src/artifacts/lineDiff.ts";
import { MOBILE } from "../src/layout/useMediaQuery.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-12-09T10:00:00Z";

describe("differences between two versions (step 38)", () => {
  it("are found line by line, the rest kept as it was", () => {
    const lines = lineDiff("a\nb\nc\nd", "a\nB\nc\nd\ne");
    expect(lines.map((l) => [l.kind, l.text, l.before, l.after])).toEqual([
      ["same", "a", 1, 1],
      ["added", "B", null, 2],
      ["removed", "b", 2, null],
      ["same", "c", 3, 3],
      ["same", "d", 4, 4],
      ["added", "e", null, 5],
    ]);
    expect(lineDiff("x\ny", "x\ny").every((l) => l.kind === "same")).toBe(true);
  });

  it("long unchanged runs are folded", () => {
    const older = Array.from({ length: 20 }, (_, i) => `ligne ${i}`).join("\n");
    const blocks = foldUnchanged(lineDiff(older, older.replace("ligne 10", "LIGNE 10")), 2);
    expect(blocks.map((b) => (b.kind === "hidden" ? b.count : b.lines.length))).toEqual([8, 6, 7]); // 10 same, -/+ the changed line, 9 same
  });
});

function message(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-artifact",
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [],
    attachments: [],
    ...fields,
  };
}

const SUMMARY: ArtifactSummary = {
  id: "art_a1b2c3",
  conversation_id: "7",
  type: "html",
  title: "Page de bienvenue",
  latest_version: 2,
  incomplete_versions: [],
  created_at: NOW,
  updated_at: NOW,
};

const CONTENTS: Record<number, string> = {
  1: "<h1>Bonjour</h1>\n<p>Menu</p>",
  2: "<h1>Bonsoir</h1>\n<p>Menu</p>",
};

function backend() {
  const state = { saved: [] as unknown[], posted: [] as Record<string, unknown>[] };
  const versions = [
    { number: 1, author: "llm", message_id: 2, size: 20, created_at: NOW },
    { number: 2, author: "llm", message_id: 2, size: 20, created_at: NOW },
  ];
  const detail = (version: number): ArtifactDetail => ({
    ...SUMMARY,
    latest_version: versions.length,
    version,
    content: CONTENTS[version],
    author: version > 2 ? "user" : "llm",
    message_id: version > 2 ? null : 2,
    version_created_at: NOW,
  });
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Artefacts",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: [
          message({ id: 1, role: "user", content: "crée" }),
          message({ id: 2, role: "assistant", parent_id: 1, content: "Voici.\n\n[[artifact:art_a1b2c3:v2]]" }),
        ],
      } satisfies Conversation),
    ),
    http.get("*/api/conversations/7/artifacts", () => HttpResponse.json([SUMMARY])),
    http.get("*/api/artifacts/art_a1b2c3", ({ request }) => {
      const version = new URL(request.url).searchParams.get("version");
      return HttpResponse.json(detail(Number(version ?? versions.length)));
    }),
    http.get("*/api/artifacts/art_a1b2c3/versions", () => HttpResponse.json(versions)),
    http.post("*/api/artifacts/art_a1b2c3/versions", async ({ request }) => {
      const body = (await request.json()) as { content: string };
      state.saved.push(body);
      CONTENTS[3] = body.content;
      versions.push({ number: 3, author: "user", message_id: 0, size: body.content.length, created_at: NOW });
      return HttpResponse.json(detail(3), { status: 201 });
    }),
    http.post("*/api/conversations/7/messages", async ({ request }) => {
      state.posted.push((await request.json()) as Record<string, unknown>);
      return new HttpResponse(
        [
          `event: user_message\ndata: ${JSON.stringify({ id: 10, parent_id: 2 })}\n\n`,
          `event: assistant_start\ndata: ${JSON.stringify({ id: 11, parent_id: 10, provider_id: 3, model: "fake-echo" })}\n\n`,
          `event: assistant_end\ndata: ${JSON.stringify({ id: 11, status: "complete", metadata: {} })}\n\n`,
        ].join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }),
  );
  return state;
}

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  renderAppAt("/c/7");
  await screen.findByRole("button", { name: /^Modèle : / });
  await user.click(await screen.findByRole("button", { name: "Ouvrir Page de bienvenue" }));
  return screen.findByRole("complementary", { name: "Artefact : Page de bienvenue" });
}

describe("editing an artifact (step 38)", () => {
  it("« Modifier » opens the editor; « Enregistrer » makes a version of yours", async () => {
    const user = userEvent.setup();
    const state = backend();
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole("radio", { name: "Code" }));
    await user.click(await within(panel).findByRole("button", { name: "Modifier" }));
    const content = await within(panel).findByLabelText("Code de « Page de bienvenue »", {}, { timeout: 5000 });
    const save = within(panel).getByRole("button", { name: "Enregistrer" });
    expect(save).toBeDisabled(); // nothing changed yet
    const view = EditorView.findFromDOM(content.closest(".cm-editor") as HTMLElement);
    if (!view) throw new Error("no editor");
    expect(view.state.doc.toString()).toBe(CONTENTS[2]);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "<h1>À la main</h1>" } });
    await user.click(save);
    await waitFor(() => expect(state.saved).toEqual([{ content: "<h1>À la main</h1>" }]));
    expect(await screen.findByText("Version 3 enregistrée")).toBeInTheDocument();
    const select = within(panel).getByRole("combobox", { name: "Version affichée" });
    await waitFor(() => expect(select).toHaveValue("3"));
    expect(within(select).getByRole("option", { name: "Version 3 (toi)" })).toBeInTheDocument();
    expect(within(panel).getByRole("radio", { name: "Aperçu" })).toBeChecked();
  });

  describe("with a change that is not saved (U10)", () => {
    async function editIt(user: ReturnType<typeof userEvent.setup>) {
      const panel = await openPanel(user);
      await user.click(within(panel).getByRole("radio", { name: "Code" }));
      await user.click(await within(panel).findByRole("button", { name: "Modifier" }));
      type("<h1>À la main</h1>", await editor(panel));
      return panel;
    }
    async function editor(panel: HTMLElement) {
      const content = await within(panel).findByLabelText("Code de « Page de bienvenue »", {}, { timeout: 5000 });
      const view = EditorView.findFromDOM(content.closest(".cm-editor") as HTMLElement);
      if (!view) throw new Error("no editor");
      return view;
    }
    const type = (text: string, view: EditorView) =>
      act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
    const asked = () => screen.findByRole("dialog", { name: "Modifications non enregistrées" });
    const closed = () => waitFor(() => expect(screen.queryByRole("complementary", { name: /^Artefact/ })).not.toBeInTheDocument());

    it("closing asks; the text stays when coming back, is lost only when asked", async () => {
      const user = userEvent.setup();
      const state = backend();
      const panel = await editIt(user);
      await user.click(within(panel).getByRole("button", { name: "Fermer l’artefact" }));
      await user.click(within(await asked()).getByRole("button", { name: "Revenir à ma saisie" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect((await editor(panel)).state.doc.toString()).toBe("<h1>À la main</h1>");
      await user.click(within(panel).getByRole("button", { name: "Fermer l’artefact" }));
      await user.click(within(await asked()).getByRole("button", { name: "Ne pas enregistrer" }));
      await closed();
      expect(state.saved).toEqual([]);
    });

    it("« Enregistrer » makes the version, then closes", async () => {
      const user = userEvent.setup();
      const state = backend();
      const panel = await editIt(user);
      await user.click(within(panel).getByRole("button", { name: "Fermer l’artefact" }));
      await user.click(within(await asked()).getByRole("button", { name: "Enregistrer" }));
      await closed();
      expect(state.saved).toEqual([{ content: "<h1>À la main</h1>" }]);
    });

    it("showing another version, or leaving the page, asks too", async () => {
      const user = userEvent.setup();
      backend();
      const panel = await editIt(user);
      const select = within(panel).getByRole("combobox", { name: "Version affichée" });
      await user.selectOptions(select, "1");
      await user.click(within(await asked()).getByRole("button", { name: "Revenir à ma saisie" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(select).toHaveValue("2");
      await user.click(screen.getByRole("link", { name: "Nouvelle conversation" }));
      await asked();
      expect(screen.getByTestId("location")).toHaveTextContent(/\/c\/7$/);
    });

    it("turning the phone keeps the panel and the text", async () => {
      const user = userEvent.setup();
      backend();
      let narrow = true;
      const listeners = new Set<() => void>();
      const spy = vi.spyOn(window, "matchMedia").mockImplementation(
        (query: string) =>
          ({
            get matches() {
              return query === MOBILE && narrow;
            },
            media: query,
            addEventListener: (_: string, listener: () => void) => {
              if (query === MOBILE) listeners.add(listener); // the editor watches "print"
            },
            removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
          }) as unknown as MediaQueryList,
      );
      const turn = () =>
        act(() => {
          narrow = !narrow;
          listeners.forEach((listener) => listener());
        });
      const panel = await editIt(user);
      expect(screen.getByRole("button", { name: "Ouvrir le menu" })).toBeInTheDocument();
      turn();
      expect(screen.getByRole("complementary", { name: "Barre latérale" })).toBeInTheDocument();
      expect(panel).toBeInTheDocument();
      turn();
      expect(screen.getByRole("button", { name: "Ouvrir le menu" })).toBeInTheDocument();
      expect(panel).toBeInTheDocument();
      expect((await editor(panel)).state.doc.toString()).toBe("<h1>À la main</h1>");
      spy.mockRestore();
    });

    it("the preview does not lose the text", async () => {
      const user = userEvent.setup();
      backend();
      const panel = await editIt(user);
      await user.click(within(panel).getByRole("radio", { name: "Aperçu" }));
      await user.click(within(panel).getByRole("radio", { name: "Code" }));
      expect((await editor(panel)).state.doc.toString()).toBe("<h1>À la main</h1>");
    });
  });

  it("« Annuler » leaves the version as it was", async () => {
    const user = userEvent.setup();
    const state = backend();
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole("radio", { name: "Code" }));
    await user.click(await within(panel).findByRole("button", { name: "Modifier" }));
    await within(panel).findByLabelText("Code de « Page de bienvenue »", {}, { timeout: 5000 });
    await user.click(within(panel).getByRole("button", { name: "Annuler" }));
    expect(within(panel).getByRole("button", { name: "Modifier" })).toBeInTheDocument();
    expect(state.saved).toEqual([]);
  });

  it("« Différences » shows what changed since the previous version", async () => {
    const user = userEvent.setup();
    backend();
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole("radio", { name: "Différences" }));
    expect(await within(panel).findByText("1 ligne(s) ajoutée(s), 1 supprimée(s)")).toBeInTheDocument();
    expect(within(panel).getByRole("combobox", { name: /Version 2 comparée à/ })).toHaveValue("1");
    const added = panel.querySelector('[data-diff="added"]');
    const removed = panel.querySelector('[data-diff="removed"]');
    expect(added).toHaveTextContent("Ajouté :<h1>Bonsoir</h1>");
    expect(removed).toHaveTextContent("Supprimé :<h1>Bonjour</h1>");
  });

  it("« Demander une modification » names the artifact in the message, sent with the open one", async () => {
    const user = userEvent.setup();
    const state = backend();
    const panel = await openPanel(user);
    const field = screen.getByRole("textbox", { name: "Message" });
    await user.type(field, "change le titre");
    await user.click(within(panel).getByRole("button", { name: "Demander une modification" }));
    await waitFor(() => expect(field).toHaveValue("@art_a1b2c3 change le titre"));
    await waitFor(() => expect(field).toHaveFocus());
    await user.click(within(panel).getByRole("button", { name: "Demander une modification" }));
    expect(field).toHaveValue("@art_a1b2c3 change le titre"); // not twice
    await user.type(field, "{Enter}");
    await waitFor(() =>
      expect(state.posted[0]).toMatchObject({ content: "@art_a1b2c3 change le titre", open_artifact: "art_a1b2c3" }),
    );
  });

  it("the card has the same button, beside « Masquer » (manual test of step 38)", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.click(await screen.findByRole("button", { name: "Demander une modification de « Page de bienvenue »" }));
    const field = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() => expect(field).toHaveValue("@art_a1b2c3 "));
    expect(screen.queryByRole("complementary", { name: /Artefact/ })).not.toBeInTheDocument();
  });

  it("« Télécharger » lists the formats and saves the source file (step 39)", async () => {
    const user = userEvent.setup();
    backend();
    const saved: Blob[] = [];
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      saved.push(blob as Blob);
      return "blob:llamatch/1";
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("page-de-bienvenue-v2.html");
    });
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole("button", { name: "Télécharger" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Fichier source (.html)", "Page HTML autonome"]);
    await user.click(screen.getByRole("menuitem", { name: "Fichier source (.html)" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(await saved[0].text()).toBe(CONTENTS[2]);
    create.mockRestore();
    click.mockRestore();
  });
});
