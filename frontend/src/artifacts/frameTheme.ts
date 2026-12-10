/**
 * The look of every artifact's document (step 36): Llamatch's colours (light or dark theme),
 * its font, a palette for charts and diagrams, and ready-made SVG classes. The model does not
 * choose the look; this sheet gives the artifacts their unity.
 *
 * SVG classes offered to the model (see the backend's artifact guides):
 *   text: t (14 px), ts (12 px, muted), th (14 px, medium); arrows: arr;
 *   boxes: <g class="c-teal"><rect …/><text class="th" …/></g> (teal, blue, amber, red,
 *   purple, green, gray).
 */
export type FrameMode = "light" | "dark";

/** A colour of the palette: soft fill, line, and text on the fill. */
interface Swatch {
  fill: string;
  stroke: string;
  text: string;
}

export const PALETTE_NAMES = ["teal", "blue", "amber", "red", "purple", "green", "gray"] as const;
export type PaletteName = (typeof PALETTE_NAMES)[number];

const PALETTE: Record<FrameMode, Record<PaletteName, Swatch>> = {
  light: {
    teal: { fill: "#d8eeea", stroke: "#147165", text: "#0c4d45" },
    blue: { fill: "#e0eaf6", stroke: "#245c9b", text: "#1a4677" },
    amber: { fill: "#f6ead2", stroke: "#a06a00", text: "#6b4400" },
    red: { fill: "#f9e2de", stroke: "#ad2318", text: "#7e1810" },
    purple: { fill: "#eee3f4", stroke: "#7b2d94", text: "#5a1f6d" },
    green: { fill: "#e0f1df", stroke: "#256a30", text: "#1b4f24" },
    gray: { fill: "#eaecee", stroke: "#5b6169", text: "#1a1c1f" },
  },
  dark: {
    teal: { fill: "#123a35", stroke: "#4fc1ae", text: "#c9efe8" },
    blue: { fill: "#172a42", stroke: "#6ea5e6", text: "#d4e4f8" },
    amber: { fill: "#3a2d10", stroke: "#e0a93a", text: "#f6e3bb" },
    red: { fill: "#3f1a16", stroke: "#ef7a6c", text: "#f9d5cf" },
    purple: { fill: "#2f1c38", stroke: "#c38be0", text: "#ecdaf5" },
    green: { fill: "#16301a", stroke: "#6cc47a", text: "#d3efd6" },
    gray: { fill: "#2a2a2e", stroke: "#a2a3aa", text: "#ececee" },
  },
};

interface Base {
  bg: string;
  surface: string;
  fg: string;
  muted: string;
  border: string;
  danger: string;
  dangerSoft: string;
}

const BASE: Record<FrameMode, Base> = {
  light: {
    bg: "#ffffff",
    surface: "#eaecee",
    fg: "#1a1c1f",
    muted: "#545a62",
    border: "#dcdfe3",
    danger: "#ad2318",
    dangerSoft: "#f9e2de",
  },
  dark: {
    bg: "#18181a",
    surface: "#1f1f22",
    fg: "#ececee",
    muted: "#a2a3aa",
    border: "#2b2b2f",
    danger: "#ef7a6c",
    dangerSoft: "#3f1a16",
  },
};

export const FONT_FAMILY = '"Llamatch Sans", ui-sans-serif, system-ui, sans-serif';

/** What the chart and diagram libraries need: the base colours and the palette's lines, in
 * order (the colours of the series). */
export function chartColors(mode: FrameMode) {
  const base = BASE[mode];
  return {
    ...base,
    font: FONT_FAMILY,
    series: PALETTE_NAMES.map((name) => PALETTE[mode][name].stroke),
    soft: PALETTE_NAMES.map((name) => PALETTE[mode][name].fill),
    texts: PALETTE_NAMES.map((name) => PALETTE[mode][name].text),
  };
}

/** The style sheet of a document; `font` is the interface font as a data: address (it
 * cannot be loaded from Llamatch: the frame loads nothing). */
export function themeCss(mode: FrameMode, font: string | null): string {
  const b = BASE[mode];
  const other: FrameMode = mode === "dark" ? "light" : "dark";
  const o = BASE[other];
  const swatches = PALETTE_NAMES.map((name) => {
    const s = PALETTE[mode][name];
    return [
      `--c-${name}: ${s.stroke}; --c-${name}-soft: ${s.fill}; --c-${name}-text: ${s.text};`,
    ].join("");
  }).join("\n  ");
  const boxes = PALETTE_NAMES.map(
    (name) =>
      `svg .c-${name} > rect, svg .c-${name} > circle, svg .c-${name} > ellipse, svg .c-${name} > path, svg .c-${name} > polygon { fill: var(--c-${name}-soft); stroke: var(--c-${name}); }\n` +
      `svg .c-${name} > text, svg .c-${name} > .th, svg .c-${name} > .t { fill: var(--c-${name}-text); }`,
  ).join("\n");
  return `${font ? `@font-face { font-family: "Llamatch Sans"; src: url(${font}) format("woff2"); font-weight: 100 1000; font-display: block; }\n` : ""}:root {
  color-scheme: ${mode};
  --bg: ${b.bg}; --surface: ${b.surface}; --fg: ${b.fg}; --fg-muted: ${b.muted};
  --border: ${b.border}; --danger: ${b.danger}; --danger-soft: ${b.dangerSoft};
  --radius: 8px; --font-sans: ${FONT_FAMILY};
  ${swatches}
}
/* A page that paints its own background in the other tone (a white page in dark mode) gets
   the colours of that tone: its unstyled text stays readable (see ADAPT_TONE). */
:root.llamatch-${other} {
  color-scheme: ${other};
  --bg: ${o.bg}; --surface: ${o.surface}; --fg: ${o.fg}; --fg-muted: ${o.muted};
  --border: ${o.border}; --danger: ${o.danger}; --danger-soft: ${o.dangerSoft};
}
html { background: var(--bg); color: var(--fg); font: 16px/1.6 var(--font-sans); }
body { margin: 0; }
button, input, select, textarea { font: inherit; color: inherit; }
svg .t { font: 400 14px var(--font-sans); fill: var(--fg); }
svg .ts { font: 400 12px var(--font-sans); fill: var(--fg-muted); }
svg .th { font: 500 14px var(--font-sans); fill: var(--fg); }
svg .arr { stroke: var(--fg-muted); stroke-width: 1.5; fill: none; }
${boxes}
#artifact-error { margin: 16px; padding: 12px 14px; border-radius: var(--radius); background: var(--danger-soft); color: var(--danger); font-size: 14px; white-space: pre-wrap; }`;
}
