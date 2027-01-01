/** Redesign, step 3: the top of a conversation (model menu, title and "…" menu). */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { Conversation } from "../src/api/conversations.ts";
import { MOBILE } from "../src/layout/useMediaQuery.ts";
import { HEADER_MENU, renderAppAt } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const NOW = "2026-11-21T10:00:00Z";
const OTHER = { ...PERSONAL, id: "Travail00001", name: "Travail" };

function backend() {
  const state = { title: "Crêpes", pinned: false, patches: [] as unknown[], deleted: 0 };
  const summary = () => ({
    id: "7",
    title: state.title,
    workspace_id: PERSONAL.id,
    pinned: state.pinned,
    created_at: NOW,
    updated_at: NOW,
  });
  const detail = () =>
    ({
      ...summary(),
      current_leaf_id: null,
      last_provider_id: 3,
      last_model: "fake-echo",
      messages: [],
    }) satisfies Conversation;
  server.use(
    http.get("*/api/workspaces", () => HttpResponse.json([PERSONAL, OTHER])),
    http.get("*/api/conversations", () => HttpResponse.json([summary()])),
    http.get("*/api/conversations/7", () => HttpResponse.json(detail())),
    http.patch("*/api/conversations/7", async ({ request }) => {
      const body = (await request.json()) as { title?: string; pinned?: boolean };
      state.patches.push(body);
      Object.assign(state, body);
      return HttpResponse.json(detail());
    }),
    http.delete("*/api/conversations/7", () => {
      state.deleted++;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return state;
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: HEADER_MENU }));
  return screen.findByRole("menu", { name: HEADER_MENU });
}

describe("the menu of the open conversation", () => {
  it("has every action, the same as in the sidebar, and the tree", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/c/7");
    const names = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((i) => i.textContent);
    const menu = await openMenu(user);
    expect(names(menu)).toEqual([
      "Renommer",
      "Épingler",
      "Déplacer vers un workspace…",
      "Voir l'arbre",
      "Exporter…",
      "Supprimer",
    ]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: HEADER_MENU })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Actions pour « Crêpes »" }));
    expect(names(await screen.findByRole("menu"))).toEqual([
      "Renommer",
      "Épingler",
      "Déplacer vers un workspace…",
      "Exporter…",
      "Supprimer",
    ]);
  });

  it("renames in place; the sidebar follows and the focus comes back", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    await user.click(within(await openMenu(user)).getByRole("menuitem", { name: "Renommer" }));
    const field = await screen.findByRole("textbox", { name: "Nouveau titre" });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, "Galettes{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: "Galettes" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Galettes" })).toBeInTheDocument();
    expect(state.patches).toEqual([{ title: "Galettes" }]);
    await waitFor(() => expect(screen.getByRole("button", { name: HEADER_MENU })).toHaveFocus());
  });

  it("pins, then offers to unpin", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    await user.click(within(await openMenu(user)).getByRole("menuitem", { name: "Épingler" }));
    await waitFor(() => expect(state.patches).toEqual([{ pinned: true }]));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(within(await openMenu(user)).getByRole("menuitem", { name: "Détacher" })).toBeInTheDocument();
  });

  it("deletes after a confirmation, then goes back to the welcome screen", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    await user.click(within(await openMenu(user)).getByRole("menuitem", { name: "Supprimer" }));
    const dialog = await screen.findByRole("dialog", { name: "Supprimer cette conversation ?" });
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.getByRole("button", { name: HEADER_MENU })).toHaveFocus());
    expect(state.deleted).toBe(0);
    await user.click(within(await openMenu(user)).getByRole("menuitem", { name: "Supprimer" }));
    const again = await screen.findByRole("dialog");
    await user.click(within(again).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(new RegExp(`^/w/${PERSONAL.id}$`)));
    expect(state.deleted).toBe(1);
  });
});

describe("the model menu", () => {
  it("« Personnaliser » tells when the model has personal settings; the focus comes back", async () => {
    const user = userEvent.setup();
    backend();
    const defaults = { temperature: null, system_prompt: null, tools_enabled: null, excluded_tools: null };
    server.use(
      http.get("*/api/model-settings", () =>
        HttpResponse.json({ defaults, mine: { temperature: 0.3, system_prompt: null, excluded_tools: null } }),
      ),
    );
    renderAppAt("/c/7");
    const model = await screen.findByRole("button", { name: /^Modèle : fake-echo/ });
    await user.click(model);
    await user.click(await screen.findByRole("button", { name: "Personnaliser fake-echo…, déjà personnalisé" }));
    const dialog = await screen.findByRole("dialog", { name: "Personnaliser fake-echo" });
    expect(within(dialog).getByLabelText("Température")).toHaveValue("0.3");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(model).toHaveFocus());
  });
});

describe("on a phone", () => {
  it("there is one bar: menu, model, new conversation and the conversation's menu", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: query === MOBILE,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    backend();
    renderAppAt("/c/7");
    const menu = await screen.findByRole("button", { name: HEADER_MENU });
    const bar = screen.getByRole("banner"); // only one
    for (const element of [
      menu,
      screen.getByRole("button", { name: "Ouvrir le menu" }),
      await screen.findByRole("button", { name: /^Modèle : / }),
      screen.getByRole("link", { name: "Nouvelle conversation" }),
    ])
      expect(bar).toContainElement(element);
  });
});
