import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FRAME_CSP, VEGA_CSP } from "../src/artifacts/frameCsp.ts";
import { frameDocument, hasPreview, scriptSafe } from "../src/artifacts/frameDocument.ts";
import { chartColors, themeCss } from "../src/artifacts/frameTheme.ts";
import { clearLibraries, fontData, LIBRARY_URLS, librariesFor } from "../src/artifacts/libraries.ts";
import { compareCells, parseTable, TableError } from "../src/artifacts/tableData.ts";
import ArtifactFrame from "../src/chat/ArtifactFrame.tsx";
import ArtifactTable from "../src/chat/ArtifactTable.tsx";
import { server } from "./server.ts";

afterEach(() => {
  clearLibraries();
  delete document.documentElement.dataset.theme;
});

function metaPolicy(html: string) {
  return /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1].replace(/&quot;/g, '"');
}

describe("documents of diagrams and charts (step 36)", () => {
  it("each type gets its libraries, its data as data, and a drawing runner", () => {
    const content = 'flowchart LR\n  a["</script><script>alert(1)</script>"] --> b';
    const html = frameDocument("mermaid", content, { libraries: ["/* mermaid lib */"] });
    expect(html).toContain("<script>/* mermaid lib */</script>");
    expect(html).toContain("mermaid.initialize");
    expect(html).toContain('securityLevel: "strict"');
    // The content is data: never able to close its script element.
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain('<script type="application/json" id="source">');
    expect(html.indexOf("/* mermaid lib */")).toBeGreaterThan(html.indexOf('id="source"'));
    expect(frameDocument("chartjs", "{}", {})).toContain("new Chart(canvas, config)");
    expect(frameDocument("vegalite", "{}", {})).toContain("vegaEmbed(view, spec");
  });

  it("only Vega-Lite charts may compile expressions ('unsafe-eval'); nothing goes out", () => {
    expect(metaPolicy(frameDocument("vegalite", "{}"))).toBe(VEGA_CSP);
    for (const type of ["html", "svg", "mermaid", "chartjs"] as const) {
      expect(metaPolicy(frameDocument(type, "<p>x</p>"))).toBe(FRAME_CSP);
      expect(FRAME_CSP).not.toContain("unsafe-eval");
    }
    expect(VEGA_CSP).toContain("connect-src 'none'");
    expect(VEGA_CSP).not.toMatch(/https?:|'self'|\*/);
  });

  it("a library cannot end its script element early", () => {
    expect(scriptSafe('a="</script>";b="<!--"')).toBe('a="\\u003c/script>";b="\\u003c!--"');
  });

  it("the theme reaches the document: colours, dark mode, font, SVG classes", () => {
    const light = frameDocument("svg", "<svg/>", { mode: "light" });
    const dark = frameDocument("svg", "<svg/>", { mode: "dark", font: "data:font/woff2;base64,AAAA" });
    expect(light).toContain('data-mode="light"');
    expect(light).toContain("color-scheme: light");
    expect(dark).toContain('data-mode="dark"');
    expect(dark).toContain("color-scheme: dark");
    expect(dark).toContain('@font-face { font-family: "Llamatch Sans"; src: url(data:font/woff2;base64,AAAA)');
    expect(light).not.toContain("@font-face");
    const css = themeCss("light", null);
    for (const rule of ["svg .th", "svg .ts", "svg .arr", "svg .c-teal > rect", "--c-amber-soft", "--fg-muted"])
      expect(css).toContain(rule);
    expect(chartColors("dark").series).toHaveLength(7);
    expect(chartColors("dark").bg).not.toBe(chartColors("light").bg);
  });

  it("previews exist for diagrams, charts and tables", () => {
    for (const type of ["mermaid", "chartjs", "vegalite", "table", "html", "svg", "markdown"] as const)
      expect(hasPreview(type)).toBe(true);
    expect(hasPreview("react")).toBe(true); // step 37
    expect(hasPreview("code")).toBe(false);
  });
});

describe("libraries written into the frames (step 36)", () => {
  it("are read from Llamatch once, in order, never from elsewhere", async () => {
    const asked: string[] = [];
    server.use(
      http.get("*/node_modules/*", ({ request }) => {
        asked.push(new URL(request.url).pathname);
        return HttpResponse.text(`/* ${asked.length} */`);
      }),
    );
    const vega = await librariesFor("vegalite");
    expect(vega).toEqual(["/* 1 */", "/* 2 */", "/* 3 */"]);
    expect(asked.map((p) => p.split("/").pop())).toEqual(["vega.min.js", "vega-lite.min.js", "vega-embed.min.js"]);
    await librariesFor("vegalite");
    expect(asked).toHaveLength(3); // kept in memory
    expect(await librariesFor("html")).toEqual([]);
    for (const urls of Object.values(LIBRARY_URLS))
      for (const url of urls ?? []) expect(url).not.toMatch(/^https?:/);
  });

  it("the font becomes a data: address; without it the system font is used", async () => {
    expect(await fontData()).toMatch(/^data:font\/woff2;base64,/);
    clearLibraries();
    server.use(http.get("*/node_modules/*", () => new HttpResponse(null, { status: 404 })));
    expect(await fontData()).toBeNull();
  });

  it("the frame follows the theme shown by Llamatch", async () => {
    document.documentElement.dataset.theme = "dark";
    render(<ArtifactFrame type="chartjs" content='{"type":"bar","data":{"labels":[],"datasets":[]}}' title="Ventes" />);
    const frame = (await screen.findByTitle("Aperçu : Ventes")) as HTMLIFrameElement;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    window.dispatchEvent(new MessageEvent("message", { data: { type: "artifact:ready" }, source: frame.contentWindow }));
    const [sent] = post.mock.calls[0] as unknown as [{ html: string }];
    expect(sent.html).toContain('data-mode="dark"');
    expect(sent.html).toContain("/* chart.umd.min.js */");
    expect(sent.html).toContain("Le graphique est invalide :"); // its messages, in French
  });
});

describe("tables (step 36)", () => {
  it("reads CSV, JSON and Markdown", () => {
    expect(parseTable('Plat;Prix\n"Poisson; braisé";4500\nAlloco;1500\n')).toEqual({
      columns: ["Plat", "Prix"],
      rows: [
        ["Poisson; braisé", "4500"],
        ["Alloco", "1500"],
      ],
    });
    expect(parseTable('[{"a":1,"b":"x"},{"a":2,"c":true}]')).toEqual({
      columns: ["a", "b", "c"],
      rows: [
        ["1", "x", ""],
        ["2", "", "true"],
      ],
    });
    expect(parseTable('{"columns":["a"],"rows":[["1"]]}').rows).toEqual([["1"]]);
    expect(parseTable("| a | b |\n|---|---|\n| 1 | 2 |")).toEqual({ columns: ["a", "b"], rows: [["1", "2"]] });
    expect(() => parseTable("  ")).toThrow(TableError);
    expect(() => parseTable("[1, 2")).toThrow(TableError);
    expect(() => parseTable('{"x": 1}')).toThrow(TableError);
  });

  it("sorts numbers as numbers", () => {
    expect(["10", "9", "1 000,5"].sort((a, b) => compareCells(a, b))).toEqual(["9", "10", "1 000,5"]);
    expect(compareCells("Été", "eau")).toBeGreaterThan(0);
  });

  it("a click on a heading sorts the column, a second click reverses it", async () => {
    const user = userEvent.setup();
    render(<ArtifactTable title="Carte" content={"Plat,Prix\nKedjenou,5000\nAlloco,1500\nGarba,1000"} />);
    const table = screen.getByRole("table", { name: "Carte" });
    const prices = () => within(table).getAllByRole("row").slice(1).map((row) => row.lastElementChild?.textContent);
    expect(prices()).toEqual(["5000", "1500", "1000"]);
    await user.click(screen.getByRole("button", { name: "Trier par « Prix »" }));
    expect(prices()).toEqual(["1000", "1500", "5000"]);
    expect(screen.getByRole("columnheader", { name: /Prix/ })).toHaveAttribute("aria-sort", "ascending");
    await user.click(screen.getByRole("button", { name: "Trier par « Prix »" }));
    expect(prices()).toEqual(["5000", "1500", "1000"]);
  });

  it("an unreadable table says why", () => {
    render(<ArtifactTable title="X" content="[1, 2" />);
    expect(screen.getByRole("alert")).toHaveTextContent(/Le tableau est illisible : JSON invalide/);
  });
});

it("waits for the libraries before creating the frame", async () => {
  const waiting: (() => void)[] = [];
  const release = () => waiting.splice(0).forEach((go) => go());
  server.use(
    http.get("*/node_modules/*", async () => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return HttpResponse.text("/* lib */");
    }),
  );
  render(<ArtifactFrame type="mermaid" content="flowchart LR; a-->b" title="Flux" />);
  await waitFor(() => expect(waiting.length).toBe(2)); // the library and the font
  expect(screen.queryByTitle("Aperçu : Flux")).not.toBeInTheDocument();
  release();
  await waitFor(() => expect(screen.getByTitle("Aperçu : Flux")).toBeInTheDocument(), { timeout: 3000 });
});

describe("colours of the artifacts (step 36)", () => {
  function luminance(hex: string): number {
    const value = hex.replace("#", "");
    const [r, g, b] = [0, 2, 4].map((i) => {
      const c = parseInt(value.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it.each(["light", "dark"] as const)("are readable in the %s theme (WCAG AA)", (mode) => {
    const c = chartColors(mode);
    expect(contrast(c.fg, c.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.muted, c.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.danger, c.dangerSoft)).toBeGreaterThanOrEqual(4.5);
    c.texts.forEach((text, i) => {
      expect(contrast(text, c.soft[i]), `text ${i}`).toBeGreaterThanOrEqual(4.5); // labels in boxes
      expect(contrast(c.series[i], c.bg), `series ${i}`).toBeGreaterThanOrEqual(3); // lines, bars
    });
  });
});
