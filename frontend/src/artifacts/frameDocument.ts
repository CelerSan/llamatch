import DOMPurify from "dompurify";
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAME_CSP, VEGA_CSP } from "./frameCsp.ts";
import { chartColors, type FrameMode, themeCss } from "./frameTheme.ts";

export { FRAME_CSP, FRAME_URL, VEGA_CSP } from "./frameCsp.ts";

/** Types shown in a frame; the others (Markdown, table, code…) are drawn by Llamatch. */
export const FRAMED_TYPES: ReadonlySet<ArtifactType> = new Set(["html", "svg", "mermaid", "chartjs", "vegalite"]);

/** Types that have a preview at this step: framed ones, Markdown and tables. */
export function hasPreview(type: ArtifactType) {
  return FRAMED_TYPES.has(type) || type === "markdown" || type === "table";
}

/** Messages a frame may send to the application; anything else is ignored. */
export type FrameMessage =
  | { type: "artifact:ready" }
  | { type: "artifact:height"; height: number }
  | { type: "artifact:error"; message: string }
  /** A question a visual sends to the chat (step 36a, sendPrompt). */
  | { type: "artifact:prompt"; text: string };

/** Longest question a visual may send (step 36a). */
export const MAX_PROMPT_CHARS = 500;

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
    case "artifact:prompt": {
      if (typeof message.text !== "string") return null;
      const text = message.text.trim();
      return text && text.length <= MAX_PROMPT_CHARS ? { type: "artifact:prompt", text } : null;
    }
    default:
      return null;
  }
}

// sendPrompt(text) of the visuals (step 36a): only asks; the application decides (see
// ArtifactFrame: a real click in this frame, not too often, not while an answer is written).
const BRIDGE = `window.sendPrompt = function (text) {
  if (typeof text !== "string") return false;
  try { parent.postMessage({ type: "artifact:prompt", text: text }, "*"); } catch (e) { return false; }
  return true;
};`;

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

const SVG_STYLE = `body { display: flex; justify-content: center; align-items: flex-start; padding: 16px; }
svg { max-width: 100%; height: auto; }`;

const DRAWING_STYLE = `#view { padding: 16px; box-sizing: border-box; }
#view svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
#view.chart { height: 400px; }`;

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

/** Code inside a <script> element: "</script" (or "<!--") written as \\u003c… cannot end it. */
export function scriptSafe(code: string): string {
  return code.replace(/<(\/script|!--)/gi, "\\u003c$1");
}

/** A value given to the page as data, never as code. */
function dataScript(id: string, value: unknown): string {
  return `<script type="application/json" id="${id}">${JSON.stringify(value).replace(/</g, "\\u003c")}</script>`;
}

// Shared by the drawings: a readable message instead of the drawing.
const FAIL = `var view = document.getElementById("view");
var source = JSON.parse(document.getElementById("source").textContent);
var setup = JSON.parse(document.getElementById("setup").textContent);
function fail(prefix, error) {
  var box = document.getElementById("artifact-error");
  box.textContent = prefix + " " + (error && error.message ? error.message : String(error));
  box.hidden = false;
  view.hidden = true;
}
// The font must be loaded before anything is measured (else labels are cut): declaring it
// is not enough, the browser loads it only when asked.
async function fontReady() {
  if (!document.fonts) return;
  try { await document.fonts.load('400 14px "Llamatch Sans"'); await document.fonts.load('500 14px "Llamatch Sans"'); }
  catch (e) {}
  await document.fonts.ready;
}
function parseJson(text) {
  try { return JSON.parse(text); }
  catch (error) { throw new Error(setup.labels.notJson + " (" + error.message + ")"); }
}`;

const RUNNERS: Partial<Record<ArtifactType, string>> = {
  mermaid: `${FAIL}
(async function () {
  try {
    await fontReady();
    var c = setup.colors;
    mermaid.initialize({
      startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true,
      theme: "base", fontFamily: c.font,
      themeVariables: {
        fontFamily: c.font, fontSize: "14px", background: c.bg, textColor: c.fg,
        primaryColor: c.soft[0], primaryBorderColor: c.series[0], primaryTextColor: c.texts[0],
        secondaryColor: c.soft[1], secondaryBorderColor: c.series[1], secondaryTextColor: c.texts[1],
        tertiaryColor: c.soft[2], tertiaryBorderColor: c.series[2], tertiaryTextColor: c.texts[2],
        lineColor: c.muted, noteBkgColor: c.soft[2], noteTextColor: c.texts[2], noteBorderColor: c.series[2],
        mainBkg: c.soft[0], nodeBorder: c.series[0], clusterBkg: c.surface, clusterBorder: c.border,
        edgeLabelBackground: c.bg, actorBkg: c.soft[0], actorBorder: c.series[0], actorTextColor: c.texts[0],
        signalColor: c.fg, signalTextColor: c.fg, labelTextColor: c.fg, darkMode: setup.mode === "dark"
      }
    });
    var result = await mermaid.render("diagram", source);
    view.innerHTML = result.svg;
  } catch (error) { fail(setup.labels.invalidDiagram, error); }
})();`,
  chartjs: `${FAIL}
(async function () {
  try {
    var config = parseJson(source);
    if (!config || typeof config !== "object" || !config.type || !config.data)
      throw new Error(setup.labels.chartShape);
    await fontReady();
    var c = setup.colors;
    Chart.defaults.color = c.muted;
    Chart.defaults.borderColor = c.border;
    Chart.defaults.font.family = c.font;
    var round = ["pie", "doughnut", "polarArea"].indexOf(config.type) >= 0;
    (config.data.datasets || []).forEach(function (set, i) {
      var n = (set.data || []).length;
      if (round) {
        if (!set.backgroundColor) set.backgroundColor = Array.from({ length: n }, function (_, k) { return c.series[k % c.series.length]; });
        if (!set.borderColor) set.borderColor = c.bg;
      } else {
        if (!set.borderColor) set.borderColor = c.series[i % c.series.length];
        if (!set.backgroundColor) set.backgroundColor = config.type === "line" ? c.soft[i % c.soft.length] : c.series[i % c.series.length];
      }
    });
    config.options = Object.assign({ responsive: true, maintainAspectRatio: false, animation: false }, config.options || {});
    view.className = "chart";
    var canvas = document.createElement("canvas");
    view.appendChild(canvas);
    new Chart(canvas, config);
  } catch (error) { fail(setup.labels.invalidChart, error); }
})();`,
  vegalite: `${FAIL}
(async function () {
  try {
    var spec = parseJson(source);
    await fontReady();
    var c = setup.colors;
    var config = {
      background: c.bg, font: c.font,
      range: { category: c.series },
      mark: { color: c.series[0] },
      axis: { domainColor: c.border, gridColor: c.border, tickColor: c.border, labelColor: c.muted, titleColor: c.fg },
      legend: { labelColor: c.muted, titleColor: c.fg },
      title: { color: c.fg },
      view: { stroke: null }
    };
    await vegaEmbed(view, spec, { actions: false, renderer: "svg", config: config });
  } catch (error) { fail(setup.labels.invalidChart, error); }
})();`,
};

/** Texts shown inside the frame, in the user's language. */
export interface FrameLabels {
  invalidDiagram: string;
  invalidChart: string;
  notJson: string;
  chartShape: string;
}

export interface FrameOptions {
  mode?: FrameMode;
  lang?: string;
  /** Interface font as a data: address (null: the system's). */
  font?: string | null;
  /** Code of the libraries the type needs, in order (see libraries.ts). */
  libraries?: string[];
  labels?: FrameLabels;
  /** Visuals (step 36a): sendPrompt() is defined. */
  bridge?: boolean;
}

const NO_LABELS: FrameLabels = {
  invalidDiagram: "Invalid diagram:",
  invalidChart: "Invalid chart:",
  notJson: "not valid JSON",
  chartShape: "a Chart.js configuration needs type and data",
};

/**
 * The document shown in the frame. Llamatch's part comes first — the policy, the theme, the
 * reporter — and the artifact after it, as written (a full page is merged into this one by
 * the browser): nothing of the artifact can run before the policy applies.
 */
export function frameDocument(type: ArtifactType, content: string, options: FrameOptions = {}): string {
  const { mode = "light", lang = "fr", font = null, libraries = [], labels = NO_LABELS, bridge = false } = options;
  const csp = type === "vegalite" ? VEGA_CSP : FRAME_CSP;
  const runner = RUNNERS[type];
  const extraStyle = type === "svg" ? SVG_STYLE : runner ? DRAWING_STYLE : "";
  const head = [
    "<!DOCTYPE html>",
    `<html lang="${escapeAttribute(lang)}" data-mode="${mode}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${themeCss(mode, font)}${extraStyle ? `\n${extraStyle}` : ""}</style>`,
    `<script>${REPORTER}</script>`,
    ...(bridge ? [`<script>${BRIDGE}</script>`] : []),
    "</head>",
  ].join("\n");
  if (type === "svg") return `${head}\n<body>\n${cleanSvg(content)}\n</body>\n</html>`;
  if (runner) {
    const setup = { mode, labels, colors: chartColors(mode) };
    return [
      head,
      "<body>",
      '<div id="view"></div>',
      '<p id="artifact-error" role="alert" hidden></p>',
      dataScript("source", content),
      dataScript("setup", setup),
      ...libraries.map((code) => `<script>${scriptSafe(code)}</script>`),
      `<script>${runner}</script>`,
      "</body>",
      "</html>",
    ].join("\n");
  }
  return `${head}\n${content}`;
}
