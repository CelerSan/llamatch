/**
 * Downloading an artifact (step 39): its source file, a page that works on its own (the
 * libraries and the font written inside, nothing loaded from elsewhere), a ZIP of a
 * mini-application's files, a PNG or SVG image of a drawing (drawn in an isolated frame, then
 * handed over), a CSV of a table. Everything is made in the browser: nothing is sent.
 */
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAME_URL, FRAMED_TYPES, type FrameLabels, frameDocument, readFrameMessage } from "./frameDocument.ts";
import { fontData, librariesFor } from "./libraries.ts";
import { isMiniApp } from "./miniApp.ts";
import { compileReact } from "./reactCompile.ts";
import { parseTable } from "./tableData.ts";
import { zipFiles } from "./zip.ts";

export type ExportFormat = "source" | "html" | "zip" | "png" | "svg" | "csv";

/** Extension of the source file of each type. */
export const SOURCE_EXTENSIONS: Record<ArtifactType, string> = {
  html: "html",
  svg: "svg",
  mermaid: "mmd",
  chartjs: "json",
  vegalite: "vl.json",
  react: "jsx",
  table: "txt",
  markdown: "md",
  code: "txt",
};

const IMAGE_TYPES: ReadonlySet<ArtifactType> = new Set(["mermaid", "chartjs", "vegalite", "svg"]);

/** The formats offered for an artifact, the source file first. */
export function exportFormats(type: ArtifactType, content: string): ExportFormat[] {
  const formats: ExportFormat[] = ["source"];
  if (FRAMED_TYPES.has(type)) formats.push("html");
  if (type === "html" && isMiniApp(content)) formats.push("zip");
  if (IMAGE_TYPES.has(type)) formats.push("png");
  if (IMAGE_TYPES.has(type) && type !== "svg") formats.push("svg"); // an SVG's source is one
  if (type === "table") formats.push("csv");
  return formats;
}

/** The extension of the source file: a table keeps the shape it was written in. */
export function sourceExtension(type: ArtifactType, content: string): string {
  if (type === "html" && isMiniApp(content)) return "json";
  if (type === "table") {
    const start = content.trimStart();
    if (start.startsWith("[") || start.startsWith("{")) return "json";
    if (start.startsWith("|")) return "md";
    return start.split("\n", 1)[0].includes("\t") ? "tsv" : "csv";
  }
  return SOURCE_EXTENSIONS[type];
}

/** A file name from a title: no accents, no spaces, nothing a system could refuse. */
export function fileBase(title: string, fallback = "artefact"): string {
  const base = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return base || fallback;
}

/** A table as CSV (comma, quotes where needed, a BOM so that spreadsheets read UTF-8). */
export function tableCsv(content: string): string {
  const { columns, rows } = parseTable(content);
  const cell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return `\ufeff${[columns, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** The files of a mini-application, as written in its JSON. */
export function miniAppFiles(content: string): [string, string][] {
  const files = (JSON.parse(content) as { files: Record<string, unknown> }).files;
  return Object.entries(files)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([name, text]) => [name.trim().replace(/^\.?\//, ""), text]);
}

/** A page that works on its own (offline, outside Llamatch): the light theme, the libraries
 * and the font written inside, the same policy as the frame (nothing loaded from elsewhere). */
export async function standaloneHtml(
  type: ArtifactType,
  content: string,
  title: string,
  labels: FrameLabels,
  lang: string,
): Promise<string> {
  const [libraries, font] = await Promise.all([librariesFor(type), fontData()]);
  const compiled = type === "react" ? await compileReact(content) : undefined;
  return frameDocument(type, content, { mode: "light", lang, font, libraries, labels, compiled, title });
}

export const CAPTURE_TIMEOUT_MS = 20_000;

/** The drawing as an image: drawn in a hidden frame like the preview's (isolated, loads
 * nothing), which hands the image over once done. */
export async function captureImage(
  type: ArtifactType,
  content: string,
  format: "png" | "svg",
  labels: FrameLabels,
  frameWidth = 900,
): Promise<{ data: string; width: number; height: number }> {
  const [libraries, font] = await Promise.all([librariesFor(type), fontData()]);
  const compiled = type === "react" ? await compileReact(content) : undefined;
  const html = frameDocument(type, content, { mode: "light", font, libraries, labels, compiled, capture: format });
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.src = FRAME_URL;
  // Not seen but laid out: a chart takes its size from its box. Behind the page rather than out
  // of the screen, where browsers stop the animations of a frame.
  Object.assign(frame.style, {
    position: "fixed",
    left: "0",
    top: "0",
    zIndex: "-1",
    opacity: "0",
    pointerEvents: "none",
    width: `${frameWidth}px`,
    height: "700px",
    border: "0",
  });
  return new Promise((resolve, reject) => {
    const finish = () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
    };
    const timer = window.setTimeout(() => {
      finish();
      reject(new Error("timeout"));
    }, CAPTURE_TIMEOUT_MS);
    function onMessage(event: MessageEvent) {
      if (event.source !== frame.contentWindow) return;
      const message = readFrameMessage(event.data);
      if (message?.type === "artifact:ready") {
        frame.contentWindow?.postMessage({ type: "artifact:render", html }, "*");
      } else if (message?.type === "artifact:capture") {
        finish();
        if ("error" in message) reject(new Error(message.error));
        else resolve(message);
      }
    }
    window.addEventListener("message", onMessage);
    document.body.append(frame);
  });
}

/** The bytes of a data: address (the application's policy does not let it fetch one). */
export function dataUrlBlob(address: string): Blob {
  const comma = address.indexOf(",");
  const head = address.slice(5, comma);
  const mime = head.split(";")[0] || "application/octet-stream";
  const body = address.slice(comma + 1);
  if (!head.endsWith(";base64")) return new Blob([decodeURIComponent(body)], { type: mime });
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export type ExportInput = { type: ArtifactType; content: string; title: string; version: number };

/** The file of one format: its name and its bytes. */
export async function exportFile(
  format: ExportFormat,
  artifact: ExportInput,
  labels: FrameLabels,
  lang: string,
): Promise<{ name: string; blob: Blob }> {
  const { type, content, title, version } = artifact;
  const base = `${fileBase(title)}-v${version}`;
  switch (format) {
    case "source":
      return {
        name: `${base}.${sourceExtension(type, content)}`,
        blob: new Blob([content], { type: "text/plain;charset=utf-8" }),
      };
    case "html":
      return {
        name: `${base}.html`,
        blob: new Blob([await standaloneHtml(type, content, title, labels, lang)], { type: "text/html;charset=utf-8" }),
      };
    case "zip":
      return { name: `${base}.zip`, blob: new Blob([zipFiles(miniAppFiles(content))], { type: "application/zip" }) };
    case "csv":
      return { name: `${base}.csv`, blob: new Blob([tableCsv(content)], { type: "text/csv;charset=utf-8" }) };
    case "png":
    case "svg": {
      const image = await captureImage(type, content, format, labels);
      const blob =
        format === "png" ? dataUrlBlob(image.data) : new Blob([image.data], { type: "image/svg+xml;charset=utf-8" });
      return { name: `${base}.${format}`, blob };
    }
  }
}

/** Hands a file to the browser's downloads. */
export function saveFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    // Revoked a little later: some browsers start reading only after the click returns.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
