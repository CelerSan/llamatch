/**
 * Languages of the interface (step 33e), with i18next.
 *
 * Every language is a folder of JSON files at the root of the project: locales/<code>/*.json
 * (one file per part of the interface, plus meta.json: the language's own name). Adding a
 * folder adds a language: it is found here at build time, without any code change.
 *
 * Choice: the language saved with the account (or remembered by this browser), else
 * "automatic": the first language of the browser that Llamatch has, else English. A key
 * missing from a translation falls back to English, then French (the reference language).
 */
import i18next, { type Resource } from "i18next";
import { initReactI18next } from "react-i18next";

export const REFERENCE_LANGUAGE = "fr";
export const FALLBACK_LANGUAGE = "en";
export const AUTOMATIC = "auto";
const STORAGE_KEY = "llamatch-language";

type Json = Record<string, unknown>;

// ../../../locales seen from src/i18n: the project's locales/ folder (/locales in Docker).
const files = import.meta.glob<Json>("../../../locales/*/*.json", {
  eager: true,
  import: "default",
});

export const resources: Resource = {};
export const languageNames: Record<string, string> = {};
for (const [path, content] of Object.entries(files)) {
  const match = /\/locales\/([^/]+)\/([^/]+)\.json$/.exec(path);
  if (!match) continue;
  const [, code, namespace] = match;
  if (namespace === "meta") {
    languageNames[code] = String((content as { name?: unknown }).name ?? code);
    continue;
  }
  (resources[code] ??= {})[namespace] = content;
}

/** The available languages, by code, sorted by their own name. */
export const languages = Object.keys(languageNames).sort((a, b) =>
  languageNames[a].localeCompare(languageNames[b]),
);
export const namespaces = [...new Set(Object.values(resources).flatMap(Object.keys))];

/** The best available language for a list of wishes ("es-MX", "de"…), or null. */
export function bestLanguage(wishes: readonly string[]): string | null {
  for (const wish of wishes) {
    const lower = wish.toLowerCase();
    if (languages.includes(lower)) return lower;
    const base = lower.split("-")[0];
    if (languages.includes(base)) return base;
  }
  return null;
}

/** The language "automatic" stands for in this browser. */
export function browserLanguage(): string {
  const wishes = typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]);
  return bestLanguage(wishes.filter(Boolean)) ?? FALLBACK_LANGUAGE;
}

/** "auto" or a language code: what the user chose (saved with the account or in this browser). */
export function resolveLanguage(choice: string | null | undefined): string {
  if (choice && choice !== AUTOMATIC && languages.includes(choice)) return choice;
  return browserLanguage();
}

export function rememberedChoice(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? AUTOMATIC;
  } catch {
    return AUTOMATIC;
  }
}

/** Applies a choice ("auto" or a code): interface, <html lang>, and this browser's memory. */
export async function chooseLanguage(choice: string): Promise<void> {
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Private browsing: the choice still applies to this page.
  }
  await i18next.changeLanguage(resolveLanguage(choice));
}

i18next.on("languageChanged", (language) => {
  if (typeof document !== "undefined") document.documentElement.lang = language;
});

export function initI18n(language = resolveLanguage(rememberedChoice())) {
  if (!i18next.isInitialized) {
    void i18next.use(initReactI18next).init({
      resources,
      lng: language,
      fallbackLng: [FALLBACK_LANGUAGE, REFERENCE_LANGUAGE],
      ns: namespaces,
      defaultNS: "common",
      interpolation: { escapeValue: false }, // React escapes everything it shows
      returnNull: false,
      initAsync: false, // resources are bundled: ready at once
    });
    if (typeof document !== "undefined") document.documentElement.lang = language;
  }
  return i18next;
}

/** The current language, for dates and numbers (Intl). */
export function currentLanguage(): string {
  return i18next.language || REFERENCE_LANGUAGE;
}

export default i18next;
