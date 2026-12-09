import DOMPurify from "dompurify";
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAME_CSP } from "./frameCsp.ts";

export { FRAME_CSP, FRAME_URL } from "./frameCsp.ts";

/** Types shown in a frame at this step; the others come with steps 36 and 37. */
export const FRAMED_TYPES: ReadonlySet<ArtifactType> = new Set(["html", "svg"]);

/** Types that have a preview at this step: framed ones, and Markdown (shown as text). */
export function hasPreview(type: ArtifactType) {
  return FRAMED_TYPES.has(type) || type === "markdown";
}

/** Messages a frame may send to the application; anything else is ignored. */
export type FrameMessage =
  | { type: "artifact:ready" }
  | { type: "artifact:height"; height: number }
  | { type: "artifact:error"; message: string };

export function readFrameMessage(data: unknown): FrameMessage | null {
  if (!data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;
  switch (message.type) {
    case "artifact:ready":
      return { type: "artifact:ready" };
    case "artifact:height":
      return typeof message.height === "number" && Number.isFinite(message.height)
        ? { type: "artifact:height", height: Math.max(0, Math.round(message.height)) }
        : null;
    case "artifact:error":
      return typeof message.message === "string"
        ? { type: "artifact:error", message: message.message.slice(0, 500) }
        : null;
    default:
      return null;
  }
}

// Reports the document's height (inline previews fit their content) and its errors.
const REPORTER = `(function () {
  function send(message) { try { parent.postMessage(message, "*"); } catch (e) {} }
  var last = -1;
  function height() {
    var root = document.documentElement, body = document.body;
    var h = Math.ceil(Math.max(root.scrollHeight, body ? body.scrollHeight : 0));
    if (h !== last) { last = h; send({ type: "artifact:height", height: h }); }
  }
  window.addEventListener("error", function (event) {
    send({ type: "artifact:error", message: String(event.message || "Error") });
  });
  window.addEventListener("load", height);
  document.addEventListener("DOMContentLoaded", function () {
    height();
    if (window.ResizeObserver) new ResizeObserver(height).observe(document.documentElement);
  });
})();`;

// Artifacts are drawn for a light page (the theme of Llamatch reaches them at a later step).
const BASE_STYLE = `html { color-scheme: light; background: Canvas; color: CanvasText; }
body { margin: 0; }`;

const SVG_STYLE = `body { display: flex; justify-content: center; align-items: flex-start; padding: 16px; }
svg { max-width: 100%; height: auto; }`;

/** An SVG image without anything that runs: scripts, event handlers, links to elsewhere
 * (DOMPurify, SVG profile). */
export function cleanSvg(content: string): string {
  return DOMPurify.sanitize(content, {
    USE_PROFILES: { svg: true, svgFilters: true },
  });
}

function escapeAttribute(value: string) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/**
 * The document shown in the frame. Llamatch's part comes first — the policy, then the
 * reporter — and the artifact after it, as written (a full page is merged into this one by
 * the browser): nothing of the artifact can run before the policy applies.
 */
export function frameDocument(type: ArtifactType, content: string, lang = "fr"): string {
  const head = [
    "<!DOCTYPE html>",
    `<html lang="${escapeAttribute(lang)}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(FRAME_CSP)}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${BASE_STYLE}${type === "svg" ? `\n${SVG_STYLE}` : ""}</style>`,
    `<script>${REPORTER}</script>`,
    "</head>",
  ].join("\n");
  if (type === "svg") return `${head}\n<body>\n${cleanSvg(content)}\n</body>\n</html>`;
  return `${head}\n${content}`;
}
