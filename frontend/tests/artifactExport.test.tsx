import { describe, expect, it, vi } from "vitest";
import {
  exportFormats,
  fileBase,
  miniAppFiles,
  sourceExtension,
  standaloneHtml,
  tableCsv,
} from "../src/artifacts/artifactExport.ts";
import { frameDocument, readFrameMessage } from "../src/artifacts/frameDocument.ts";
import { crc32, zipFiles } from "../src/artifacts/zip.ts";

vi.mock("../src/artifacts/libraries.ts", () => ({
  librariesFor: (type: string) => Promise.resolve(type === "chartjs" ? ["window.Chart = function () {};"] : []),
  fontData: () => Promise.resolve("data:font/woff2;base64,AAAA"),
}));

/** The files of a stored (uncompressed) archive, read back. */
function unzip(bytes: Uint8Array): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const files: Record<string, string> = {};
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const name = decoder.decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const data = bytes.subarray(at + 30 + nameLength, at + 30 + nameLength + size);
    expect(crc32(data)).toBe(crc);
    files[name] = decoder.decode(data);
    at += 30 + nameLength + size;
  }
  // The end record counts every file.
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  expect(view.getUint16(end + 10, true)).toBe(Object.keys(files).length);
  return files;
}

describe("artifact export (step 39)", () => {
  it("writes scripts that can run, for every type drawn in an image", () => {
    for (const type of ["html", "svg", "mermaid", "chartjs", "vegalite", "react"] as const) {
      const content = type === "svg" ? "<svg></svg>" : "<p>x</p>";
      const html = frameDocument(type, content, { capture: "png", compiled: { code: "" } });
      const page = new DOMParser().parseFromString(html, "text/html");
      const scripts = [...page.querySelectorAll("script:not([type])")].map((s) => s.textContent ?? "");
      expect(scripts.some((s) => s.includes("artifact:capture")), type).toBe(true);
      // Compiled, not run: a mistake in the quotes of these texts is a syntax error.
      for (const script of scripts) expect(() => new Function(script), type).not.toThrow();
      expect(html).not.toContain("\u0000");
    }
  });

  it("offers the formats that make sense for each type", () => {
    expect(exportFormats("chartjs", "{}")).toEqual(["source", "html", "png", "svg"]);
    expect(exportFormats("svg", "<svg/>")).toEqual(["source", "html", "png"]);
    expect(exportFormats("html", "<h1>x</h1>")).toEqual(["source", "html"]);
    expect(exportFormats("html", '{"files": {}}')).toEqual(["source", "html", "zip"]);
    expect(exportFormats("react", "export default () => null")).toEqual(["source", "html"]);
    expect(exportFormats("table", "a,b")).toEqual(["source", "csv"]);
    expect(exportFormats("markdown", "# x")).toEqual(["source"]);
  });

  it("names files after the title, and the source by its kind", () => {
    expect(fileBase("Ventes de janvier à juin !")).toBe("ventes-de-janvier-a-juin");
    expect(fileBase("   ")).toBe("artefact");
    expect(sourceExtension("mermaid", "flowchart LR")).toBe("mmd");
    expect(sourceExtension("react", "")).toBe("jsx");
    expect(sourceExtension("html", '{"files": {}}')).toBe("json");
    expect(sourceExtension("table", "| a |")).toBe("md");
    expect(sourceExtension("table", "a\tb")).toBe("tsv");
  });

  it("a table becomes CSV, quoted where needed", () => {
    const csv = tableCsv('[{"Plat": "Garba", "Note": "Bon, \\"très\\""}]');
    expect(csv).toBe('﻿Plat,Note\r\nGarba,"Bon, ""très"""\r\n');
  });

  it("a ZIP holds every file of the mini-application, as written", () => {
    const content = JSON.stringify({
      files: { "index.html": "<h1>Tâches</h1>", "./app.js": "console.log('é');", "style.css": "h1{}" },
    });
    const files = unzip(zipFiles(miniAppFiles(content)));
    expect(files).toEqual({ "index.html": "<h1>Tâches</h1>", "app.js": "console.log('é');", "style.css": "h1{}" });
  });

  it("a standalone page has its libraries, font and title inside, and nothing from elsewhere", async () => {
    const page = await standaloneHtml("chartjs", '{"type": "bar", "data": {}}', "Ventes <T1>", NO_LABELS, "fr");
    expect(page).toContain("<title>Ventes &lt;T1&gt;</title>");
    expect(page).toContain("window.Chart = function () {};");
    expect(page).toContain("data:font/woff2;base64,AAAA");
    expect(page).toContain('data-mode="light"');
    expect(page).toContain("connect-src 'none'"); // the frame's policy goes with it
    expect(page).not.toMatch(/\b(?:src|href)\s*=\s*["']?(?:https?:|\/\/)/i);
  });

  it("only an image export asks the drawing to be handed over", () => {
    expect(frameDocument("mermaid", "flowchart LR")).not.toContain('id="capture"');
    const page = frameDocument("mermaid", "flowchart LR", { capture: "png" });
    expect(page).toContain('"format":"png"');
    expect(page).toContain("htmlLabels: false");
    expect(frameDocument("svg", "<svg></svg>", { capture: "svg" })).toContain("window.__llamatchDrawn = true");
  });

  it("an image from a frame is checked before use", () => {
    expect(readFrameMessage({ type: "artifact:capture", data: "data:image/png;base64,AA", width: 10, height: 5 })).toEqual(
      { type: "artifact:capture", data: "data:image/png;base64,AA", width: 10, height: 5 },
    );
    expect(readFrameMessage({ type: "artifact:capture", data: "x", width: 0, height: 5 })).toBeNull();
    expect(readFrameMessage({ type: "artifact:capture", data: 3, width: 1, height: 1 })).toBeNull();
    expect(readFrameMessage({ type: "artifact:capture", error: "boom" })).toEqual({
      type: "artifact:capture",
      error: "boom",
    });
  });
});

const NO_LABELS = {
  invalidDiagram: "",
  invalidChart: "",
  notJson: "",
  chartShape: "",
  invalidComponent: "",
  noComponent: "",
  runtimeError: "",
  unknownModule: "",
  invalidApp: "",
  appJson: "",
  appShape: "",
  appIndex: "",
};
