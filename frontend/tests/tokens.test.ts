import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chartColors, type FrameMode } from "../src/artifacts/frameTheme.ts";

/** Design tokens: WCAG AA contrast of every text/background pair, in both themes. */

const css = readFileSync(join(__dirname, "../src/styles/tokens.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const open = css.indexOf("{", start);
  let depth = 0;
  let end = open;
  for (; end < css.length; end++) {
    if (css[end] === "{") depth++;
    if (css[end] === "}" && --depth === 0) break;
  }
  const body = css.slice(open + 1, end);
  return Object.fromEntries(
    [...body.matchAll(/--ll-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}

const themes = {
  light: block('[data-theme="light"]'),
  dark: block('[data-theme="dark"] {'),
};
const systemDark = block(':root:not([data-theme="light"])');

function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// [foreground, background, minimum ratio]: 4.5 for text, 3 for controls and focus rings.
const PAIRS: [string, string, number][] = [
  ...["bg", "surface", "surface-muted", "surface-hover"].flatMap(
    (bg): [string, string, number][] => [
      ["fg", bg, 4.5],
      ["fg-muted", bg, 4.5],
    ],
  ),
  ["accent", "bg", 4.5], // links
  ["accent", "surface", 4.5],
  ["accent-fg", "accent", 4.5], // primary button
  ["accent-fg", "accent-hover", 4.5],
  ["accent-strong", "accent-soft", 4.5], // accent badge
  ["fg", "accent-soft", 4.5], // selected text
  ...(["success", "warning", "danger", "info"] as const).flatMap(
    (state): [string, string, number][] => [
      [state, `${state}-soft`, 4.5],
      [state, "surface", 4.5],
    ],
  ),
  ["border-strong", "surface", 3], // input borders
  ["border-strong", "bg", 3],
  ["focus", "bg", 3],
  ["focus", "surface", 3],
  ["focus", "surface-muted", 3],
  // Code colouring, on the background of code blocks.
  ...["keyword", "string", "number", "comment", "function", "type", "attr", ""].map(
    (kind): [string, string, number] => [kind ? `code-${kind}` : "fg", "surface-muted", 4.5],
  ),
];

describe.each(Object.entries(themes))("%s theme", (_name, tokens) => {
  it.each(PAIRS)("%s on %s ≥ %s:1", (fg, bg, min) => {
    expect(tokens[fg], fg).toMatch(/^#[0-9a-f]{6}$/);
    expect(tokens[bg], bg).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(min);
  });
});

describe("token sets", () => {
  it("light and dark define the same tokens", () => {
    expect(Object.keys(themes.dark).sort()).toEqual(Object.keys(themes.light).sort());
  });

  it("the system dark theme is the same as the explicit dark theme", () => {
    expect(systemDark).toEqual(themes.dark);
  });

  // Two places cannot read the CSS variables: the artifacts' isolated frames and index.html.
  it.each(["light", "dark"] as FrameMode[])("the artifacts use the same colours (%s)", (mode) => {
    const tokens = themes[mode];
    expect(chartColors(mode)).toMatchObject({
      bg: tokens.surface,
      surface: tokens["surface-muted"],
      fg: tokens.fg,
      muted: tokens["fg-muted"],
      border: tokens.border,
      danger: tokens.danger,
    });
  });

  it("the browser's bar has the colour of the page", () => {
    const html = readFileSync(join(__dirname, "../index.html"), "utf8");
    const bars = [...html.matchAll(/name="theme-color" content="(#\w{6})"/g)].map((m) => m[1]);
    expect(bars).toEqual([themes.light.bg, themes.dark.bg]);
  });
});
