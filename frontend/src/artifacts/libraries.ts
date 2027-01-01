/**
 * Libraries that draw diagrams and charts (step 36), and the interface font: copies from the
 * project's own packages, served by Llamatch itself — never a CDN, so it works offline.
 *
 * An artifact's frame has an opaque origin and loads nothing, not even from Llamatch. So the
 * application reads each file once (same origin, kept in memory) and writes it inside the
 * frame's document. Relative paths on purpose: these files are not "exports" of their
 * packages.
 */
import fontUrl from "../../node_modules/@fontsource-variable/google-sans-flex/files/google-sans-flex-latin-wght-normal.woff2?url";
import chartUrl from "../../node_modules/chart.js/dist/chart.umd.min.js?url";
import mermaidUrl from "../../node_modules/mermaid/dist/mermaid.min.js?url";
import vegaEmbedUrl from "../../node_modules/vega-embed/build/vega-embed.min.js?url";
import vegaLiteUrl from "../../node_modules/vega-lite/build/vega-lite.min.js?url";
import vegaUrl from "../../node_modules/vega/build/vega.min.js?url";
// React artifacts (step 37): React's own CommonJS files (React 19 has no browser build), the
// icons and Tailwind's browser build, in the order of REACT_MODULES (reactCompile.ts).
import schedulerUrl from "../../node_modules/scheduler/cjs/scheduler.production.js?url";
import reactUrl from "../../node_modules/react/cjs/react.production.js?url";
import jsxRuntimeUrl from "../../node_modules/react/cjs/react-jsx-runtime.production.js?url";
import reactDomUrl from "../../node_modules/react-dom/cjs/react-dom.production.js?url";
import reactDomClientUrl from "../../node_modules/react-dom/cjs/react-dom-client.production.js?url";
import lucideUrl from "../../node_modules/lucide-react/dist/cjs/lucide-react.js?url";
import tailwindUrl from "../../node_modules/@tailwindcss/browser/dist/index.global.js?url";
import type { ArtifactType } from "../api/artifacts.ts";
import { dataUrl } from "./dataUrl.ts";

/** The files each type needs, in loading order (none for the others). */
export const LIBRARY_URLS: Partial<Record<ArtifactType, string[]>> = {
  mermaid: [mermaidUrl],
  chartjs: [chartUrl],
  vegalite: [vegaUrl, vegaLiteUrl, vegaEmbedUrl],
  react: [schedulerUrl, reactUrl, jsxRuntimeUrl, reactDomUrl, reactDomClientUrl, lucideUrl, tailwindUrl],
};

export const FONT_URL = fontUrl;

const cache = new Map<string, Promise<string>>();

function remember(url: string, read: () => Promise<string>): Promise<string> {
  let found = cache.get(url);
  if (!found) {
    found = read();
    found.catch(() => cache.delete(url)); // tried again next time
    cache.set(url, found);
  }
  return found;
}

async function fetchOk(url: string) {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response;
}

/** The code of the libraries `type` needs, in order. */
export function librariesFor(type: ArtifactType): Promise<string[]> {
  return Promise.all(
    (LIBRARY_URLS[type] ?? []).map((url) => remember(url, () => fetchOk(url).then((r) => r.text()))),
  );
}

/** A font file as a data: address. */
export function readFont(url: string): Promise<string> {
  return remember(url, async () => dataUrl(await (await fetchOk(url)).arrayBuffer(), "font/woff2"));
}

/** The interface font as a data: address, or null if it cannot be read (the documents then
 * use the system's font). */
export const fontData = (): Promise<string | null> => readFont(FONT_URL).catch(() => null);

/** Forgets what was read (tests). */
export function clearLibraries() {
  cache.clear();
}
