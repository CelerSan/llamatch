/** « Paramètres »: the list of its pages, the four sections of the administration, and who may
 * see them. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

/** Every address of the administration: its section and its tab. */
const ADMIN_PAGES = [
  ["/admin/users", "Utilisateurs", "Utilisateurs"],
  ["/admin/settings", "Utilisateurs", "Inscriptions"],
  ["/admin/providers", "Modèles", "Fournisseurs"],
  ["/admin/models", "Modèles", "Modèles"],
  ["/admin/embeddings", "Modèles", "Embeddings"],
  ["/admin/tools", "Outils", "Outils"],
  ["/admin/mcp", "Outils", "MCP"],
  ["/admin/audio", "Système", "Audio et vidéo"],
  ["/admin/audit", "Système", "Journal"],
] as const;

const PAGES = [
  ["/account", "Mon compte"],
  ["/settings/personas", "Personas"],
  ["/settings/commands", "Commandes"],
  ["/import", "Importer"],
] as const;

const settings = async () => within(await screen.findByRole("navigation", { name: "Paramètres" }));
const address = () => screen.getByTestId("location").textContent;

function asSimpleUser() {
  server.use(
    http.get("*/api/auth/me", () =>
      HttpResponse.json({
        id: "2",
        username: "alice",
        display_name: "Alice",
        email: null,
        role: "user",
        must_change_password: false,
      }),
    ),
  );
}

describe("the settings", () => {
  it("lists the pages of the account, then the sections of the administration", async () => {
    renderAppAt("/account");
    const nav = await settings();
    const links = (name: string) =>
      within(nav.getByRole("group", { name })).getAllByRole("link").map((l) => l.textContent);
    expect(links("Pour toi")).toEqual(["Mon compte", "Personas", "Commandes", "Importer"]);
    expect(links("Administration")).toEqual(["Utilisateurs", "Modèles", "Outils", "Système"]);
  });

  it.each(PAGES)("%s: same address, marked in the list", async (path, name) => {
    renderAppAt(path);
    expect(await screen.findByRole("heading", { level: 1, name })).toBeInTheDocument();
    expect(address()).toBe(path);
    expect((await settings()).getByRole("link", { current: "page" })).toHaveTextContent(name);
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("goes from one page to another", async () => {
    const user = userEvent.setup();
    renderAppAt("/account");
    await user.click((await settings()).getByRole("link", { name: "Commandes" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Commandes" })).toBeInTheDocument();
    await user.click((await settings()).getByRole("link", { name: "Système" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Système" })).toBeInTheDocument();
    expect(address()).toBe("/admin/audio");
    await user.click(screen.getByRole("link", { name: "Journal" }));
    expect(address()).toBe("/admin/audit");
  });
});

describe("the administration", () => {
  it.each(ADMIN_PAGES)("%s: same address, in the section %s", async (path, section, tab) => {
    renderAppAt(path);
    expect(await screen.findByRole("heading", { level: 1, name: section })).toBeInTheDocument();
    expect(address()).toBe(path);
    expect((await settings()).getByRole("link", { current: true })).toHaveTextContent(section);
    const tabs = within(screen.getByRole("navigation", { name: section }));
    expect(tabs.getByRole("link", { current: "page" })).toHaveTextContent(tab);
  });

  it("/admin opens the users", async () => {
    renderAppAt("/admin");
    await waitFor(() => expect(address()).toBe("/admin/users"));
  });
});

describe("a simple user", () => {
  it("only sees the pages of the account", async () => {
    asSimpleUser();
    renderAppAt("/account");
    const nav = await settings();
    expect(nav.getAllByRole("link")).toHaveLength(4);
    expect(nav.queryByRole("group", { name: "Administration" })).not.toBeInTheDocument();
  });

  it.each(["/admin", ...ADMIN_PAGES.map(([path]) => path)])("is refused %s, and nothing is asked", async (path) => {
    asSimpleUser();
    const asked: string[] = [];
    server.use(
      http.all("*/api/admin/*", ({ request }) => {
        asked.push(request.url);
        return HttpResponse.json({ detail: "Accès réservé aux administrateurs." }, { status: 403 });
      }),
    );
    renderAppAt(path);
    expect(
      await screen.findByRole("heading", { name: "Accès réservé aux administrateurs" }),
    ).toBeInTheDocument();
    expect(asked).toEqual([]);
  });
});
