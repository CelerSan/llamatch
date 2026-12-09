import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Rule of step 15/28: every colour comes from the design tokens (src/styles/tokens.css), so
 * both themes work everywhere. Components never write a colour themselves.
 */

const SRC = join(__dirname, "../src");
// The only places where colours are defined: the interface's tokens, and the colours of the
// artifacts' documents (step 36) — an isolated frame cannot read the interface's CSS
// variables, so they are written there once; their contrast is checked in artifactCharts.test.
const ALLOWED = new Set(["styles/tokens.css", "artifacts/frameTheme.ts"]);

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const RULES: [string, RegExp][] = [
  ["Tailwind palette colour", new RegExp(`\\b[a-z:-]*(?:bg|text|border|ring|outline|fill|stroke|from|to|via|divide|placeholder|decoration|accent|caret|shadow)-(?:${PALETTE})-\\d{2,3}\\b`)],
  ["black or white", /\b(?:bg|text|border|ring|fill|stroke|divide|outline)-(?:black|white)\b/],
  ["hexadecimal colour", /#[0-9a-fA-F]{3,8}\b(?![\w-]*\s*[:{])/],
  ["rgb/hsl colour", /\b(?:rgba?|hsla?|oklch)\(/],
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

describe("no hard-coded colour in the interface", () => {
  it("every colour comes from the design tokens", () => {
    const problems: string[] = [];
    for (const path of files(SRC)) {
      const name = relative(SRC, path);
      if (ALLOWED.has(name)) continue;
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (line.trim().startsWith("//") || line.trim().startsWith("*")) return; // comments
          for (const [kind, pattern] of RULES) {
            if (pattern.test(line)) problems.push(`${name}:${index + 1} ${kind}: ${line.trim()}`);
          }
        });
    }
    expect(problems).toEqual([]);
  });

  it("detects what it is meant to detect", () => {
    const sample = ["bg-stone-500", "hover:text-red-700", "bg-black/40", "color: #ff0000", "rgb(0 0 0)"];
    for (const line of sample) {
      expect(RULES.some(([, pattern]) => pattern.test(line)), line).toBe(true);
    }
    for (const line of ["bg-surface", "text-fg-muted", "var(--ll-accent)", "bg-accent-soft"]) {
      expect(RULES.some(([, pattern]) => pattern.test(line)), line).toBe(false);
    }
  });
});
