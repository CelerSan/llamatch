import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

/** Rule 9: no CDN, no online font. Everything the page loads comes from Llamatch itself. */

const root = join(__dirname, "..");

function files(dir: string, extensions: string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, extensions);
    return extensions.some((ext) => name.endsWith(ext)) ? [path] : [];
  });
}

const EXTERNAL_URL = /url\(\s*["']?(https?:)?\/\//i;
const EXTERNAL_IMPORT = /@import\s+(url\()?\s*["']?(https?:)?\/\//i;
const KNOWN_CDNS = /fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg\.com|cdnjs|use\.typekit/i;


describe("no external resource", () => {
  it("index.html loads nothing from another site", () => {
    const html = readFileSync(join(root, "index.html"), "utf8");
    const references = [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    expect(references.length).toBeGreaterThan(0);
    for (const ref of references) expect(ref, ref).toMatch(/^\/(?!\/)/);
  });

  it("our stylesheets and sources reference no CDN", () => {
    for (const path of files(join(root, "src"), [".css", ".ts", ".tsx"])) {
      const text = readFileSync(path, "utf8");
      expect(text, path).not.toMatch(EXTERNAL_URL);
      expect(text, path).not.toMatch(EXTERNAL_IMPORT);
      expect(text, path).not.toMatch(KNOWN_CDNS);
    }
  });

  it("the fonts are files bundled with the application", () => {
    const css = readFileSync(join(root, "src/index.css"), "utf8");
    const packages = [...css.matchAll(/@import "(@fontsource[^"]+)";/g)].map((m) => m[1]);
    expect(packages).toEqual([
      "@fontsource-variable/google-sans-flex",
      "@fontsource-variable/source-serif-4",
    ]);
    for (const pkg of packages) {
      const fontCss = join(root, "node_modules", pkg, "index.css");
      const text = readFileSync(fontCss, "utf8");
      expect(text).not.toMatch(EXTERNAL_URL);
      const urls = [...text.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) expect(existsSync(join(dirname(fontCss), url)), url).toBe(true);
    }
  });

  it("the favicon is a local file", () => {
    const svg = readFileSync(join(root, "public/favicon.svg"), "utf8");
    expect(svg).toContain("<svg");
    expect(svg).not.toMatch(/(href|src)="https?:/);
  });
});
