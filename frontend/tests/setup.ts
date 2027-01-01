import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";
import i18n, { initI18n } from "../src/i18n/index.ts";
import { forgetDrafts } from "../src/chat/messageDrafts.ts";
import { server } from "./server.ts";

// Tests read the interface in French, the reference language (step 33e): the test browser is a
// French one, and a test that changes the language gets French back afterwards.
for (const [name, value] of [["language", "fr-FR"], ["languages", ["fr-FR", "fr"]]] as const) {
  Object.defineProperty(window.navigator, name, { value, configurable: true });
}
initI18n("fr");

// findBy…/waitFor wait up to 8 s (1 s by default): the first render of a file is slow when the
// whole suite runs in parallel on a busy machine (3 s was sometimes too short). Assertions are
// unchanged.
configure({ asyncUtilTimeout: 8000 });

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(async () => {
  cleanup();
  server.resetHandlers();
  window.localStorage.removeItem("llamatch-language");
  forgetDrafts(); // a message typed in a test is not found again in the next one
  if (i18n.language !== "fr") await i18n.changeLanguage("fr");
});
afterAll(() => server.close());

// jsdom lacks a few browser APIs used by Radix UI (menus, tooltips, dialogs).
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
// …and a few measures CodeMirror asks for (step 38: the artifact editor).
const noRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect(0, 0, 0, 0);
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;
