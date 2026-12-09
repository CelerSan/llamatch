import { scriptSafe } from "./scriptSafe.ts";

/**
 * Mini-applications (step 37): an html artifact may be several files, written as JSON
 * `{ "files": { "index.html": "…", "app.js": "…", "style.css": "…" } }`. They are put back
 * into one page here: each stylesheet, script or SVG image index.html points to is written
 * inside it (the frame loads nothing, not even from Llamatch).
 */

export type MiniApp = { html: string } | { error: "json" | "shape" | "index"; detail?: string };

/** An html artifact written as JSON is a mini-application (a page starts with "<"). */
export function isMiniApp(content: string): boolean {
  return /^\s*\{/.test(content);
}

const path = (name: string) => name.trim().replace(/^\.?\//, "");

function attribute(tag: string, name: string): string | null {
  const found = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return found ? (found[1] ?? found[2] ?? found[3]) : null;
}

export function assembleMiniApp(content: string): MiniApp {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch (error) {
    return { error: "json", detail: error instanceof Error ? error.message : String(error) };
  }
  const raw = (data as { files?: unknown } | null)?.files;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "shape" };
  const files = new Map<string, string>();
  for (const [name, text] of Object.entries(raw)) {
    if (typeof text !== "string") return { error: "shape" };
    files.set(path(name), text);
  }
  const pages = [...files.keys()].filter((name) => name.toLowerCase().endsWith(".html"));
  const entry = files.get("index.html") ?? (pages.length === 1 ? files.get(pages[0]) : undefined);
  if (entry === undefined) return { error: "index" };

  const file = (address: string | null) => (address === null ? undefined : files.get(path(address)));
  let html = entry.replace(/<link\b[^>]*>/gi, (tag) => {
    const css = /\bstylesheet\b/i.test(attribute(tag, "rel") ?? "") ? file(attribute(tag, "href")) : undefined;
    return css === undefined ? tag : `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
  });
  html = html.replace(/<script\b([^>]*)>\s*<\/script>/gi, (tag, attributes: string) => {
    const code = file(attribute(attributes, "src"));
    if (code === undefined) return tag;
    const kept = attributes.replace(/\s*\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, "");
    return `<script${kept}>${scriptSafe(code)}</script>`;
  });
  html = html.replace(/(\bsrc\s*=\s*)(["'])([^"']+\.svg)\2/gi, (whole, start: string, quote: string, address: string) => {
    const svg = file(address);
    return svg === undefined ? whole : `${start}${quote}data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}${quote}`;
  });
  return { html };
}
