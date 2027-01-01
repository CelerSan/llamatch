import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOBILE } from "../src/layout/useMediaQuery.ts";
import { renderAppAt, USER_MENU } from "./render.tsx";
import { server } from "./server.ts";

const NOW = new Date().toISOString();

beforeEach(() => {
  server.use(
    http.get("*/api/conversations", () =>
      HttpResponse.json([{ id: "7", title: "Recette des crêpes", created_at: NOW, updated_at: NOW }]),
    ),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function phone() {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query === MOBILE,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

const address = () => screen.getByTestId("location").textContent;

describe("the account menu", () => {
  it("replaces the links of the bottom: the pages are real links", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    const sidebar = await screen.findByRole("complementary", { name: "Barre latérale" });
    await within(sidebar).findByRole("link", { name: "Documents" });
    await within(sidebar).findByRole("link", { name: "Recette des crêpes" });
    expect(within(sidebar).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Llamatch",
      "Nouvelle conversation",
      "Documents",
      "Recette des crêpes",
    ]);

    await user.click(within(sidebar).getByRole("button", { name: USER_MENU }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu).getAllByRole("menuitem").map((entry) => [entry.textContent, entry.getAttribute("href")]),
    ).toEqual([
      ["Paramètres", "/account"],
      ["Administration", "/admin"],
      ["Design", "/design"],
      ["Raccourcis clavier", null],
      ["Se déconnecter", null],
    ]);
  });

  it("works with the keyboard: Enter opens a page and closes the menu, Escape gives the focus back", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    const button = await screen.findByRole("button", { name: USER_MENU });
    button.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(button).toHaveFocus();

    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(address()).toBe("/admin/users"));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("a click on a page opens it and closes the menu", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    await user.click(await screen.findByRole("button", { name: USER_MENU }));
    await user.click(await screen.findByRole("menuitem", { name: "Paramètres" }));
    await waitFor(() => expect(address()).toBe("/account"));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("« Raccourcis clavier » shows the help, then the focus comes back", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    const button = await screen.findByRole("button", { name: USER_MENU });
    await user.click(button);
    await user.click(await screen.findByRole("menuitem", { name: "Raccourcis clavier" }));
    expect(await screen.findByRole("dialog", { name: "Raccourcis clavier" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("is also in the folded sidebar", async () => {
    window.localStorage.setItem("llamatch.sidebar-collapsed", "1");
    const user = userEvent.setup();
    renderAppAt("/");
    const sidebar = await screen.findByRole("complementary", { name: "Barre latérale" });
    await user.click(await within(sidebar).findByRole("button", { name: USER_MENU }));
    expect(await screen.findByRole("menuitem", { name: "Administration" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Se déconnecter" })).toBeInTheDocument();
  });
});

describe("the drawer of a phone", () => {
  async function openDrawer(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Ouvrir le menu" }));
    return within(await screen.findByRole("dialog", { name: "Menu" }));
  }
  const closed = () =>
    waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument());

  it("closes after a choice in the account menu", async () => {
    const user = userEvent.setup();
    phone();
    renderAppAt("/");
    let drawer = await openDrawer(user);
    await user.click(drawer.getByRole("button", { name: USER_MENU }));
    await user.click(await screen.findByRole("menuitem", { name: "Paramètres" }));
    await closed();
    expect(address()).toBe("/account");

    drawer = await openDrawer(user);
    await user.click(drawer.getByRole("button", { name: USER_MENU }));
    await user.click(await screen.findByRole("menuitem", { name: "Raccourcis clavier" }));
    await closed();
    expect(await screen.findByRole("dialog", { name: "Raccourcis clavier" })).toBeInTheDocument();
    // The button of the account went away with the drawer: the focus goes to the drawer's.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir le menu" })).toHaveFocus());
  });

  it("the search opened from it has the focus at once, and gives it back to the menu button", async () => {
    const user = userEvent.setup();
    phone();
    renderAppAt("/");
    const drawer = await openDrawer(user);
    await user.click(drawer.getByRole("button", { name: /^Rechercher/ }));
    await closed();
    await screen.findByRole("dialog", { name: "Rechercher une conversation" });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Mots à chercher" })).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir le menu" })).toHaveFocus());
  });

  it("closes after the choice of a workspace; Escape in a menu closes only this menu", async () => {
    const user = userEvent.setup();
    phone();
    renderAppAt("/account");
    const drawer = await openDrawer(user);
    await user.click(await drawer.findByRole("button", { name: /^Workspace : / }));
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeInTheDocument();

    await user.click(drawer.getByRole("button", { name: /^Workspace : / }));
    await user.click((await screen.findAllByRole("menuitemradio"))[0]);
    await closed();
    expect(address()).toMatch(/^\/w\//);
  });

  it("the menu of each conversation is always visible there", async () => {
    const user = userEvent.setup();
    phone();
    renderAppAt("/");
    const drawer = await openDrawer(user);
    const button = await drawer.findByRole("button", { name: "Actions pour « Recette des crêpes »" });
    expect(button.parentElement).toHaveClass("max-md:opacity-100");
  });
});

describe("renaming in the sidebar", () => {
  it("gives the focus back to the conversation after Escape", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    await user.dblClick(await screen.findByRole("link", { name: "Recette des crêpes" }));
    await screen.findByRole("textbox", { name: "Nouveau titre" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("link", { name: "Recette des crêpes" })).toHaveFocus());
  });
});
