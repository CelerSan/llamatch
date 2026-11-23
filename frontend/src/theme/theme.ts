/**
 * Colour theme. "system" follows the operating system (no data-theme attribute: the CSS
 * media query decides); "light" / "dark" force it on <html data-theme="…">.
 * The choice is saved with the user's account (Mon compte > Apparence) and kept in this
 * browser too, so it applies as soon as the page opens.
 */
export type Theme = "light" | "dark" | "system";

export function currentTheme(root: HTMLElement = document.documentElement): Theme {
  const value = root.dataset.theme;
  return value === "light" || value === "dark" ? value : "system";
}

/** The theme actually shown, once the system preference is resolved. */
export function effectiveTheme(root: HTMLElement = document.documentElement): "light" | "dark" {
  const theme = currentTheme(root);
  if (theme !== "system") return theme;
  const prefersDark =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  return prefersDark ? "dark" : "light";
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement) {
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}

const KEY = "llamatch.theme";

function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark" || value === "system";
}

/** The theme last used in this browser ("system" if none or storage is unavailable). */
export function loadRememberedTheme(): Theme {
  try {
    const value = window.localStorage.getItem(KEY);
    return isTheme(value) ? value : "system";
  } catch {
    return "system";
  }
}

/** Applies a theme and remembers it in this browser. */
export function chooseTheme(theme: Theme) {
  applyTheme(theme);
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Storage unavailable: the account's choice is applied again at the next login.
  }
}
