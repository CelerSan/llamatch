import { useSyncExternalStore } from "react";
import { effectiveTheme } from "./theme.ts";

/** Calls `onChange` when the theme shown changes: <html data-theme> or the system's choice. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const media =
    typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  media?.addEventListener?.("change", onChange);
  return () => {
    observer.disconnect();
    media?.removeEventListener?.("change", onChange);
  };
}

/** The theme actually shown ("light" or "dark"), kept up to date (artifacts follow it). */
export function useEffectiveTheme(): "light" | "dark" {
  return useSyncExternalStore(subscribe, () => effectiveTheme(), () => "light");
}
