/** Step 33e: choosing the language of the interface. */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { apiRequest } from "../src/api/client.ts";
import { formatDuration } from "../src/chat/reasoningDuration.ts";
import { formatSize } from "../src/chat/fileLabels.ts";
import i18n, {
  bestLanguage,
  browserLanguage,
  chooseLanguage,
  languageNames,
  languages,
  resolveLanguage,
} from "../src/i18n/index.ts";
import { formatNumber } from "../src/i18n/format.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

function browserLanguages(...wishes: string[]) {
  Object.defineProperty(window.navigator, "languages", { value: wishes, configurable: true });
  Object.defineProperty(window.navigator, "language", { value: wishes[0], configurable: true });
}

afterEach(() => browserLanguages("fr-FR", "fr"));

describe("languages found in locales/", () => {
  it("are listed with their own names", () => {
    expect(languages).toEqual(expect.arrayContaining(["de", "en", "es", "fr"]));
    expect(languageNames).toMatchObject({ de: "Deutsch", en: "English", es: "Español", fr: "Français" });
  });
});

describe("choice of the language", () => {
  it("automatic: the first language of the browser that Llamatch has", () => {
    expect(bestLanguage(["es-MX", "en"])).toBe("es");
    expect(bestLanguage(["de-AT"])).toBe("de");
    expect(bestLanguage(["ru-RU", "ru"])).toBeNull();
    browserLanguages("es-ES", "es");
    expect(browserLanguage()).toBe("es");
  });

  it("a browser in a language Llamatch does not have (Russian) gets English", () => {
    browserLanguages("ru-RU", "ru");
    expect(browserLanguage()).toBe("en");
    expect(resolveLanguage("auto")).toBe("en");
  });

  it("a choice saved with the account wins over the browser", () => {
    browserLanguages("es-ES");
    expect(resolveLanguage("de")).toBe("de");
    expect(resolveLanguage("xx")).toBe("es"); // unknown: automatic
  });

  it("a key missing from a language falls back to English, then French", () => {
    i18n.addResource("fr", "test_only", "both", "français");
    i18n.addResource("en", "test_only", "both", "english");
    i18n.addResource("fr", "test_only", "french", "seulement en français");
    try {
      expect(i18n.getFixedT("de")("test_only:both")).toBe("english");
      expect(i18n.getFixedT("de")("test_only:french")).toBe("seulement en français");
    } finally {
      for (const language of ["fr", "en"]) i18n.removeResourceBundle(language, "test_only");
    }
  });
});

describe("the interface in another language", () => {
  it("the login page follows the browser's language (Spanish)", async () => {
    browserLanguages("es-ES", "es");
    await chooseLanguage("auto");
    server.use(http.get("*/api/auth/me", () => HttpResponse.json({ detail: "x" }, { status: 401 })));
    renderAppAt("/login");
    expect(await screen.findByRole("heading", { name: "Iniciar sesión en Llamatch" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("es");
  });

  it("the server is asked to answer in the chosen language", async () => {
    let sent: string | null = null;
    server.use(
      http.get("*/api/health", ({ request }) => {
        sent = request.headers.get("Accept-Language");
        return HttpResponse.json({ status: "ok" });
      }),
    );
    await chooseLanguage("de");
    await apiRequest("/health");
    expect(sent).toBe("de");
  });

  it("dates, numbers and sizes follow the language", async () => {
    await chooseLanguage("en");
    expect(formatNumber(1.5, { minimumFractionDigits: 1 })).toBe("1.5");
    expect(formatDuration(2400)).toBe("2.4 s");
    expect(formatSize(1536 * 1024)).toBe("1.5 MB");
    await chooseLanguage("fr");
    expect(formatNumber(1.5, { minimumFractionDigits: 1 })).toBe("1,5");
    expect(formatSize(1536 * 1024)).toBe("1,5 Mo");
    expect(formatSize(2.1 * 1024 ** 3)).toBe("2,1 Go");
  });

  it("the account page switches the language at once and saves it", async () => {
    let saved: unknown = null;
    server.use(
      http.put("*/api/preferences", async ({ request }) => {
        saved = await request.json();
        return HttpResponse.json({ theme: "system", language: "en" });
      }),
    );
    renderAppAt("/account");
    const select = await screen.findByLabelText("Langue de l'interface");
    expect(screen.getByRole("option", { name: "Deutsch" })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "en" } });
    expect(await screen.findByRole("heading", { name: "My account" })).toBeInTheDocument();
    await waitFor(() => expect(saved).toEqual({ language: "en" }));
  });

  it("the language saved with the account is applied after login", async () => {
    server.use(http.get("*/api/preferences", () => HttpResponse.json({ theme: "system", language: "de" })));
    renderAppAt("/account");
    expect(await screen.findByRole("heading", { name: "Mein Konto" })).toBeInTheDocument();
  });
});
