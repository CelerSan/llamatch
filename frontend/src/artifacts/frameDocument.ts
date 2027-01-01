import DOMPurify from "dompurify";
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAME_CSP, VEGA_CSP } from "./frameCsp.ts";
import { chartColors, FONT_FAMILY, type FrameMode, themeCss } from "./frameTheme.ts";
import { assembleMiniApp, isMiniApp } from "./miniApp.ts";
import { type Compiled, REACT_MODULES } from "./reactCompile.ts";
import { scriptSafe } from "./scriptSafe.ts";

export { FRAME_CSP, FRAME_URL, VEGA_CSP } from "./frameCsp.ts";
export { scriptSafe } from "./scriptSafe.ts";

/** Types shown in a frame; the others (Markdown, table, code…) are drawn by Llamatch. */
export const FRAMED_TYPES: ReadonlySet<ArtifactType> = new Set([
  "html",
  "svg",
  "mermaid",
  "chartjs",
  "vegalite",
  "react",
]);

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
  | { type: "artifact:prompt"; text: string }
  /** The drawing as an image (step 39, export): a data: address (PNG) or SVG text. */
  | { type: "artifact:capture"; data: string; width: number; height: number }
  | { type: "artifact:capture"; error: string };

/** Largest image a frame may hand over (step 39). */
export const MAX_CAPTURE_CHARS = 40_000_000;

/** Tallest part of a page drawn in an image (step 66). */
const MAX_PAGE_HEIGHT = 4000;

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
    case "artifact:capture": {
      if (typeof message.error === "string")
        return { type: "artifact:capture", error: message.error.slice(0, 500) };
      const { data, width, height } = message;
      if (typeof data !== "string" || !data || data.length > MAX_CAPTURE_CHARS) return null;
      if (typeof width !== "number" || typeof height !== "number") return null;
      if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return null;
      return { type: "artifact:capture", data, width: Math.round(width), height: Math.round(height) };
    }
    default:
      return null;
  }
}

// sendPrompt(text) of the visuals (step 36a): only asks; the application decides (see
// ArtifactFrame: a real click in this frame, not too often, not while an answer is written).
/** A page that paints its own background (body or html) in the other tone than Llamatch's
 * theme takes that tone's colours: Llamatch's light text must not be inherited by the
 * buttons and paragraphs of a white page in dark mode (and the reverse). */
const ADAPT_TONE = `(function () {
  function tone(colour) {
    var m = /rgba?\\(([\\d.]+)[ ,]+([\\d.]+)[ ,]+([\\d.]+)(?:[ ,/]+([\\d.]+))?/.exec(colour || "");
    if (!m || (m[4] !== undefined && Number(m[4]) < 0.5)) return null;
    var light = (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255;
    return light > 0.6 ? "light" : light < 0.4 ? "dark" : null;
  }
  function adapt() {
    var root = document.documentElement;
    var mode = root.getAttribute("data-mode");
    root.classList.remove("llamatch-light", "llamatch-dark");
    var own = document.body ? tone(getComputedStyle(document.body).backgroundColor) : null;
    if (!own) own = tone(getComputedStyle(root).backgroundColor);
    if (own && own !== mode) root.classList.add("llamatch-" + own);
  }
  document.addEventListener("DOMContentLoaded", adapt);
  window.addEventListener("load", adapt);
})();`;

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
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason;
    send({ type: "artifact:error", message: String(reason && reason.message ? reason.message : reason) });
  });
  // Forms (step 37): the frame may not send them (sandbox without allow-forms), and the
  // browser then does not even announce them. The page's own code still gets its "submit"
  // event (nothing is ever sent): a click on a submit button, or Enter in a lone field.
  function announce(form, submitter) {
    if (!form.noValidate && form.checkValidity && !form.checkValidity()) { form.reportValidity(); return; }
    var event;
    try { event = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: submitter }); }
    catch (e) { event = new Event("submit", { bubbles: true, cancelable: true }); }
    form.dispatchEvent(event);
  }
  document.addEventListener("click", function (event) {
    var target = event.target;
    var button = target && target.closest ? target.closest("button, input[type=submit], input[type=image]") : null;
    if (!button || event.defaultPrevented || !button.form || button.disabled) return;
    var kind = (button.getAttribute("type") || (button.tagName === "BUTTON" ? "submit" : "")).toLowerCase();
    if (kind === "submit" || kind === "image") announce(button.form, button);
  });
  document.addEventListener("keydown", function (event) {
    var field = event.target;
    if (event.key !== "Enter" || event.defaultPrevented || event.isComposing) return;
    if (!field || field.tagName !== "INPUT" || !field.form) return;
    if (/^(button|checkbox|radio|file|reset|submit|image|color|range)$/.test(field.type)) return;
    // With a submit button, the browser clicks it (see above).
    if (field.form.querySelector("button:not([type]), button[type=submit], input[type=submit], input[type=image]")) return;
    announce(field.form, null);
  });
  window.addEventListener("load", height);
  document.addEventListener("DOMContentLoaded", function () {
    height();
    if (window.ResizeObserver) new ResizeObserver(height).observe(document.documentElement);
  });
})();`;

// React artifacts (step 37): the libraries are CommonJS files, each written inside define();
// require() gives them, and the component's compiled code, to one another.
const MODULE_LOADER = `var process = { env: { NODE_ENV: "production" } };
var __llamatch = { factories: {}, done: {} };
function define(name, factory) { __llamatch.factories[name] = factory; }
function require(name) {
  var done = __llamatch.done[name];
  if (done) return done.exports;
  var factory = __llamatch.factories[name];
  if (!factory) throw new Error(__llamatch.unknown.replace("{module}", name));
  var module = { exports: {} };
  __llamatch.done[name] = module;
  factory.call(module.exports, module, module.exports, require);
  return module.exports;
}`;

const REACT_RUNNER = `(function () {
  var setup = JSON.parse(document.getElementById("setup").textContent);
  var root = document.getElementById("root");
  function fail(prefix, error, report) {
    var message = prefix + " " + (error && error.message ? error.message : String(error));
    var box = document.getElementById("artifact-error");
    box.textContent = message;
    box.hidden = false;
    root.hidden = true;
    if (report) try { parent.postMessage({ type: "artifact:error", message: message }, "*"); } catch (e) {}
  }
  __llamatch.unknown = setup.labels.unknownModule;
  if (setup.compileError) return fail(setup.labels.invalidComponent, setup.compileError, false);
  try {
    var exported = require("artifact");
    var Component = exported["default"];
    if (!Component) for (var name in exported) if (/^[A-Z]/.test(name)) { Component = exported[name]; break; }
    if (!Component || (typeof Component !== "function" && typeof Component !== "object"))
      return fail(setup.labels.invalidComponent, setup.labels.noComponent, false);
    var React = require("react");
    require("react-dom/client").createRoot(root, {
      onUncaughtError: function (error) { fail(setup.labels.runtimeError, error, true); }
    }).render(React.createElement(Component));
  } catch (error) { fail(setup.labels.runtimeError, error, true); }
})();`;

// Export (step 39): once the drawing is done (window.__llamatchDrawn), it is turned into an
// image here, in the frame, and handed to the application. SVG: the drawing's own markup, with
// the font and the background written in. PNG: that SVG (or the chart's canvas) drawn on a
// canvas at twice its size.
// A whole page or component (step 66, pictures of a conversation's page): copied as it looks
// once started, styles written in, into an SVG drawn the same way.
const CAPTURE = `(function () {
  var options = JSON.parse(document.getElementById("capture").textContent);
  function send(message) { try { parent.postMessage(message, "*"); } catch (e) {} }
  function failed(error) { send({ type: "artifact:capture", error: String(error && error.message ? error.message : error) }); }
  function pageRules() {
    var rules = [];
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      try { Array.prototype.forEach.call(sheet.cssRules, function (rule) { rules.push(rule.cssText); }); } catch (e) {}
    });
    return rules;
  }
  function svgText(svg, width, height) {
    var copy = svg.cloneNode(true);
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    copy.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
    if (!copy.getAttribute("viewBox")) copy.setAttribute("viewBox", "0 0 " + width + " " + height);
    copy.setAttribute("width", String(width));
    copy.setAttribute("height", String(height));
    copy.style.maxWidth = "none";
    var style = document.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent = (options.font ? "@font-face { font-family: 'Llamatch Sans'; src: url(" + options.font + ") format('woff2'); font-weight: 100 900; }\\n" : "")
      + "svg { font-family: " + options.fontFamily + "; }";
    // An SVG of the model may use the colours and the classes of Llamatch's theme.
    if (options.themed) {
      style.textContent = pageRules().join("\\n");
      copy.style.width = width + "px";
      copy.style.height = height + "px";
    }
    var back = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    var box = copy.viewBox.baseVal;
    back.setAttribute("x", String(box.x)); back.setAttribute("y", String(box.y));
    back.setAttribute("width", String(box.width)); back.setAttribute("height", String(box.height));
    back.setAttribute("fill", options.background);
    copy.insertBefore(back, copy.firstChild);
    copy.insertBefore(style, copy.firstChild);
    return new XMLSerializer().serializeToString(copy);
  }
  function toPng(draw, width, height) {
    var scale = options.scale;
    var canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    var context = canvas.getContext("2d");
    context.fillStyle = options.background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    draw(context, canvas.width, canvas.height);
    return { data: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
  }
  function image(source) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("image")); };
      img.src = source;
    });
  }
  function pageText(width, height) {
    // Entrance effects are ended: the picture shows the page once settled.
    (document.getAnimations ? document.getAnimations() : []).forEach(function (effect) {
      try { effect.finish(); } catch (e) {}
      try { effect.commitStyles(); } catch (e) {}
    });
    var root = document.documentElement, copy = root.cloneNode(true);
    var drawn = root.querySelectorAll("canvas"), copies = copy.querySelectorAll("canvas");
    for (var i = 0; i < drawn.length; i++) {
      var picture = document.createElement("img"), box = drawn[i].getBoundingClientRect();
      try { picture.src = drawn[i].toDataURL("image/png"); } catch (e) { continue; }
      picture.setAttribute("style", drawn[i].getAttribute("style") || "");
      picture.style.width = box.width + "px";
      picture.style.height = box.height + "px";
      copies[i].replaceWith(picture);
    }
    var fields = root.querySelectorAll("input, textarea"), written = copy.querySelectorAll("input, textarea");
    for (var j = 0; j < fields.length; j++) {
      if (fields[j].tagName === "TEXTAREA") written[j].textContent = fields[j].value;
      else if (fields[j].type === "checkbox" || fields[j].type === "radio") written[j].toggleAttribute("checked", fields[j].checked);
      else written[j].setAttribute("value", fields[j].value);
    }
    copy.querySelectorAll("script, style, link, meta, title, iframe, object, embed, template").forEach(function (node) { node.remove(); });
    var rules = pageRules();
    rules.push("* { animation: none !important; transition: none !important; }");
    var style = document.createElement("style");
    style.textContent = rules.join("\\n");
    copy.querySelector("head").appendChild(style);
    var text = new XMLSerializer().serializeToString(copy).replace(/[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\ufffe\\uffff]/g, "");
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><foreignObject width="100%" height="100%">'
      + text + "</foreignObject></svg>";
  }
  async function capturePage() {
    await new Promise(function (resolve) { setTimeout(resolve, 600); });
    if (document.fonts) await document.fonts.ready;
    var body = document.body;
    var width = document.documentElement.clientWidth;
    var height = Math.min(options.maxHeight, Math.max(1, body.scrollHeight, Math.ceil(body.getBoundingClientRect().bottom)));
    var source = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(pageText(width, height));
    var img = await image(source);
    if (img.decode) await img.decode();
    try { return toPng(function (context, w, h) { context.drawImage(img, 0, 0, w, h); }, width, height); }
    // Safari does not give such a drawing back: the SVG itself is the picture.
    catch (e) { return { data: source, width: width * options.scale, height: height * options.scale }; }
  }
  async function capture() {
    if (options.page) return capturePage();
    var view = document.getElementById("view");
    var canvas = view ? view.querySelector("canvas") : null;
    var svg = canvas ? null : (view ? view.querySelector("svg") : document.querySelector("body > svg"));
    if (!canvas && !svg) throw new Error("nothing drawn");
    var rect = (canvas || svg).getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) throw new Error("nothing drawn");
    var width = Math.max(1, Math.ceil(rect.width)), height = Math.max(1, Math.ceil(rect.height));
    if (canvas) {
      var png = toPng(function (context, w, h) { context.drawImage(canvas, 0, 0, w, h); }, width, height);
      if (options.format === "png") return png;
      return { width: width, height: height, data: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
        + '" viewBox="0 0 ' + width + " " + height + '"><image href="' + png.data + '" width="' + width + '" height="' + height + '"/></svg>' };
    }
    var text = svgText(svg, width, height);
    if (options.format === "svg") return { data: text, width: width, height: height };
    var img = await image("data:image/svg+xml;charset=utf-8," + encodeURIComponent(text));
    return toPng(function (context, w, h) { context.drawImage(img, 0, 0, w, h); }, width, height);
  }
  var tries = 0;
  function look() {
    var error = document.getElementById("artifact-error");
    if (error && !error.hidden && error.textContent) return failed(error.textContent);
    if (!window.innerWidth || (!options.page && !window.__llamatchDrawn)) {
      if (++tries > 200) return failed("timeout");
      return setTimeout(look, 100);
    }
    setTimeout(function () {
      capture().then(function (result) {
        send({ type: "artifact:capture", data: result.data, width: result.width, height: result.height });
      }, failed);
    }, 100);
  }
  if (document.readyState === "complete") look(); else window.addEventListener("load", look);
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
  // A new frame may have no size yet (tab in the background, busy machine): nothing could be
  // measured, and the image would be empty.
  for (var i = 0; setup.capture && !window.innerWidth && i < 200; i++)
    await new Promise(function (resolve) { setTimeout(resolve, 50); });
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
    // An image export draws labels as SVG text: HTML labels would make the image unreadable
    // by the canvas (step 39).
    var labels = setup.capture ? { htmlLabels: false, flowchart: { htmlLabels: false } } : {};
    mermaid.initialize(Object.assign(labels, {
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
    }));
    var result = await mermaid.render("diagram", source);
    view.innerHTML = result.svg;
    window.__llamatchDrawn = true;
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
    window.__llamatchDrawn = true;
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
    window.__llamatchDrawn = true;
  } catch (error) { fail(setup.labels.invalidChart, error); }
})();`,
};

/** Texts shown inside the frame, in the user's language. */
export interface FrameLabels {
  invalidDiagram: string;
  invalidChart: string;
  notJson: string;
  chartShape: string;
  /** React artifacts and mini-applications (step 37). */
  invalidComponent: string;
  noComponent: string;
  runtimeError: string;
  /** "{module}" is replaced by the module's name. */
  unknownModule: string;
  invalidApp: string;
  appJson: string;
  appShape: string;
  appIndex: string;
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
  /** React artifacts (step 37): the component compiled by reactCompile.ts. */
  compiled?: Compiled;
  /** Page title (step 39: a page saved on its own). */
  title?: string;
  /** Step 39: once drawn, the drawing is handed over as this image (step 66: PNG only for a
   * page or a component). */
  capture?: "png" | "svg";
}

const NO_LABELS: FrameLabels = {
  invalidDiagram: "Invalid diagram:",
  invalidChart: "Invalid chart:",
  notJson: "not valid JSON",
  chartShape: "a Chart.js configuration needs type and data",
  invalidComponent: "Invalid component:",
  noComponent: "the code must export a component (export default)",
  runtimeError: "Error:",
  unknownModule: "module {module} is not available",
  invalidApp: "Invalid application:",
  appJson: "not valid JSON",
  appShape: "the content must be JSON files with an index.html",
  appIndex: "index.html is missing",
};

function escapeText(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * The document shown in the frame. Llamatch's part comes first — the policy, the theme, the
 * reporter — and the artifact after it, as written (a full page is merged into this one by
 * the browser): nothing of the artifact can run before the policy applies.
 */
export function frameDocument(type: ArtifactType, content: string, options: FrameOptions = {}): string {
  const {
    mode = "light",
    lang = "fr",
    font = null,
    libraries = [],
    labels = NO_LABELS,
    bridge = false,
    compiled,
    title,
    capture,
  } = options;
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
    ...(title ? [`<title>${escapeText(title)}</title>`] : []),
    `<style>${themeCss(mode, font)}${extraStyle ? `\n${extraStyle}` : ""}</style>`,
    `<script>${REPORTER}</script>`,
    `<script>${ADAPT_TONE}</script>`,
    ...(bridge ? [`<script>${BRIDGE}</script>`] : []),
    "</head>",
  ].join("\n");
  const captured = capture
    ? [
        dataScript("capture", {
          format: capture,
          font,
          fontFamily: FONT_FAMILY,
          background: chartColors(mode).bg,
          scale: 2,
          themed: type === "svg",
          page: type === "html" || type === "react",
          maxHeight: MAX_PAGE_HEIGHT,
        }),
        `<script>${CAPTURE}</script>`,
      ].join("\n")
    : "";
  if (type === "svg") {
    const drawn = captured ? `\n<script>window.__llamatchDrawn = true;</script>\n${captured}` : "";
    return `${head}\n<body>\n${cleanSvg(content)}${drawn}\n</body>\n</html>`;
  }
  if (type === "react") {
    // The libraries: the CommonJS modules in REACT_MODULES order, then Tailwind (any other
    // file after them is written as is).
    const modules = libraries.slice(0, REACT_MODULES.length);
    const setup = {
      labels,
      compileError: compiled && "error" in compiled ? compiled.error : !compiled ? labels.noComponent : null,
    };
    return [
      head,
      "<body>",
      '<div id="root"></div>',
      '<p id="artifact-error" role="alert" hidden></p>',
      dataScript("setup", setup),
      `<script>${MODULE_LOADER}</script>`,
      ...modules.map(
        (code, i) =>
          `<script>define(${JSON.stringify(REACT_MODULES[i])}, function (module, exports, require) {\n${scriptSafe(code)}\n});</script>`,
      ),
      ...libraries.slice(REACT_MODULES.length).map((code) => `<script>${scriptSafe(code)}</script>`),
      ...(compiled && "code" in compiled
        ? [`<script>define("artifact", function (module, exports, require) {\n${scriptSafe(compiled.code)}\n});</script>`]
        : []),
      `<script>${REACT_RUNNER}</script>`,
      ...(captured ? [captured] : []),
      "</body>",
      "</html>",
    ].join("\n");
  }
  // A page is written as it is: what draws it comes before.
  const start = captured ? `${head}\n${captured}` : head;
  if (type === "html" && isMiniApp(content)) {
    const app = assembleMiniApp(content);
    if ("html" in app) return `${start}\n${app.html}`;
    const reason = { json: labels.appJson, shape: labels.appShape, index: labels.appIndex }[app.error];
    const text = `${labels.invalidApp} ${reason}${app.detail ? ` (${app.detail})` : ""}`;
    return `${head}\n<body>\n<p id="artifact-error" role="alert">${escapeText(text)}</p>\n</body>\n</html>`;
  }
  if (runner) {
    const setup = { mode, labels, colors: chartColors(mode), capture: !!capture };
    return [
      head,
      "<body>",
      '<div id="view"></div>',
      '<p id="artifact-error" role="alert" hidden></p>',
      dataScript("source", content),
      dataScript("setup", setup),
      ...libraries.map((code) => `<script>${scriptSafe(code)}</script>`),
      `<script>${runner}</script>`,
      ...(captured ? [captured] : []),
      "</body>",
      "</html>",
    ].join("\n");
  }
  return `${start}\n${content}`;
}
