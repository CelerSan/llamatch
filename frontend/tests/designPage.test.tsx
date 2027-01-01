import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canSeeDesignPage } from "../src/designAccess.ts";
import { applyTheme, currentTheme, effectiveTheme } from "../src/theme/theme.ts";
import { renderAppAt, USER_MENU } from "./render.tsx";

// The test document stands for index.html: same language and title.
const indexHtml = readFileSync(join(__dirname, "../index.html"), "utf8");
beforeEach(() => {
  document.documentElement.lang = /<html lang="([^"]+)"/.exec(indexHtml)?.[1] ?? "";
  document.title = /<title>([^<]+)<\/title>/.exec(indexHtml)?.[1] ?? "";
});
afterEach(() => {
  applyTheme("system");
});

/** axe-core errors on the page. The test harness's location probe is not part of the app.
 * `withPopup`: a menu is open; Radix renders it at the root of the page, outside the
 * landmarks, which axe's "region" best-practice rule (not a WCAG criterion) reports. */
async function accessibilityViolations({ withPopup = false } = {}) {
  const results = await axe.run(
    { exclude: [['[data-testid="location"]']] },
    { resultTypes: ["violations"], rules: { region: { enabled: !withPopup } } },
  );
  return results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
  );
}

async function openDesignPage() {
  renderAppAt("/design");
  return screen.findByRole("heading", { level: 1, name: "Système de design" });
}

describe("/design page", () => {
  it("shows the tokens, the logo, the fonts and every component", async () => {
    await openDesignPage();
    for (const section of ["Couleurs", "Logo", "Typographie", "Formes et espaces", "Composants"]) {
      expect(screen.getByRole("heading", { level: 2, name: section })).toBeInTheDocument();
    }
    // Both themes side by side.
    expect(screen.getByRole("heading", { name: "Thème clair" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Thème sombre" })).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "Llamatch" }).length).toBeGreaterThanOrEqual(4);
    const components = screen.getByRole("region", { name: "Composants" });
    for (const name of ["Envoyer", "Annuler", "Supprimer", "Copier", "Actions", "Ouvrir un dialogue"]) {
      expect(within(components).getAllByRole("button", { name })[0]).toBeInTheDocument();
    }
    expect(within(components).getAllByRole("switch")).toHaveLength(3);
    expect(within(components).getByLabelText("Modèle")).toBeInTheDocument();
    expect(within(components).getByRole("button", { name: "Réflexion (3 secondes)" })).toBeInTheDocument();
  });

  it("switches between the light and dark themes", async () => {
    const user = userEvent.setup();
    await openDesignPage();
    await user.click(screen.getByRole("button", { name: "Passer au thème sombre" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    await user.click(screen.getByRole("button", { name: "Passer au thème clair" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("has no accessibility error (axe-core), in both themes", async () => {
    const user = userEvent.setup();
    await openDesignPage();
    expect(await accessibilityViolations()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Passer au thème sombre" }));
    expect(await accessibilityViolations()).toEqual([]);
  });

  it("has no accessibility error with a menu and a dialog open", async () => {
    const user = userEvent.setup();
    await openDesignPage();
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menu");
    expect(await accessibilityViolations({ withPopup: true })).toEqual([]);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Ouvrir un dialogue" }));
    await screen.findByRole("dialog");
    expect(await accessibilityViolations()).toEqual([]);
  });

  it("is in the account menu of administrators", async () => {
    renderAppAt("/");
    await userEvent.setup().click(await screen.findByRole("button", { name: USER_MENU }));
    const link = await screen.findByRole("menuitem", { name: "Design" });
    expect(link).toHaveAttribute("href", "/design");
  });

  it("the menu, the dialog and the notifications work with the keyboard", async () => {
    const user = userEvent.setup();
    await openDesignPage();
    screen.getByRole("button", { name: "Actions" }).focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByText("Dernière action : Dupliquer")).toBeInTheDocument();

    screen.getByRole("button", { name: "Ouvrir un dialogue" }).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Succès" }));
    expect(await screen.findByText("Enregistré")).toBeInTheDocument();
  });
});

describe("index.html", () => {
  it("declares the French language and a title", () => {
    expect(indexHtml).toContain('<html lang="fr">');
    expect(indexHtml).toContain("<title>Llamatch</title>");
  });
});

describe("design page access", () => {
  it("exists only in development (never in production, not even for administrators)", () => {
    expect(canSeeDesignPage({ role: "user" }, true)).toBe(true);
    expect(canSeeDesignPage({ role: "admin" }, false)).toBe(false);
    expect(canSeeDesignPage({ role: "user" }, false)).toBe(false);
    expect(canSeeDesignPage(null, false)).toBe(false);
  });
});

describe("theme", () => {
  it("system by default, then forced light or dark on <html>", () => {
    expect(currentTheme()).toBe("system");
    expect(effectiveTheme()).toBe("light"); // jsdom: no dark preference
    applyTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(effectiveTheme()).toBe("dark");
    applyTheme("system");
    expect(document.documentElement).not.toHaveAttribute("data-theme");
  });
});
