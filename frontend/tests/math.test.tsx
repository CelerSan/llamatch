import { render } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import Markdown from "../src/chat/markdown/Markdown.tsx";
import { normalizeMath } from "../src/chat/markdown/normalizeMath.ts";
import ToastProvider from "../src/components/ui/ToastProvider.tsx";

function show(markdown: string) {
  return render(
    <ToastProvider>
      <main>
        <Markdown>{markdown}</Markdown>
      </main>
    </ToastProvider>,
  ).container;
}

afterEach(() => {
  delete document.documentElement.dataset.theme;
});

describe("formulas", () => {
  it("$E=mc^2$ produces an inline KaTeX formula", () => {
    const container = show("La formule $E=mc^2$ est célèbre.");
    const formula = container.querySelector(".katex");
    expect(formula).not.toBeNull();
    expect(container.querySelector(".katex-display")).toBeNull();
    expect(formula?.querySelector("annotation")).toHaveTextContent("E=mc^2");
    expect(container).toHaveTextContent(/La formule .* est célèbre\./);
  });

  it("\\[ \\int_0^1 x\\,dx \\] produces a KaTeX block", () => {
    const container = show("Calculons : \\[ \\int_0^1 x\\,dx \\] fin.");
    const display = container.querySelector(".katex-display");
    expect(display).not.toBeNull();
    expect(display?.querySelector("annotation")).toHaveTextContent("\\int_0^1 x\\,dx");
    expect(container.querySelector(".code-block")).toBeNull(); // never a code block
  });

  it("\\( … \\) is an inline formula, $$ … $$ on its own lines a block", () => {
    const container = show("En ligne \\(a^2 + b^2 = c^2\\).\n\n$$\n\\sum_{k=1}^{n} k\n$$");
    expect(container.querySelectorAll(".katex")).toHaveLength(2);
    expect(container.querySelectorAll(".katex-display")).toHaveLength(1);
  });

  it("the #latex answer of the fake LLM: four formulas, two of them blocks", () => {
    const answer = String.raw`Formule en ligne : $E = mc^2$, et une autre : \(a^2 + b^2 = c^2\).

Formule en bloc :

$$
\int_0^{+\infty} e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

Et une somme :

\[
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
\]
`;
    const container = show(answer);
    expect(container.querySelectorAll(".katex")).toHaveLength(4);
    expect(container.querySelectorAll(".katex-display")).toHaveLength(2);
    expect(container.querySelector(".katex-error")).toBeNull();
  });

  it.each([
    "ça coûte 5 $ et 10 $",
    "ça coûte 5$ et 10$",
    "between $5 and $10",
    "un seul $ ici",
  ])("amounts stay plain text: %s", (text) => {
    const container = show(text);
    expect(container.querySelector(".katex")).toBeNull();
    expect(container).toHaveTextContent(text);
  });

  it("formulas inside code are left as code", () => {
    const container = show("Écris `$x$` ou :\n\n```latex\n\\[ x \\]\n$y$\n```");
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.querySelector(":not(pre) > code")).toHaveTextContent("$x$");
    expect(container.querySelector("pre")).toHaveTextContent("\\[ x \\] $y$");
  });

  it("a formula still being written does not break the answer", () => {
    const container = show("Début $$\\frac{1}{");
    expect(container).toHaveTextContent("Début");
  });

  it("an unknown command is shown in the danger colour, the rest is still drawn", () => {
    const container = show("$\\fracc{1}{2}$");
    const unknown = [...container.querySelectorAll(".katex-html [style]")].find(
      (el) => el.textContent === "\\fracc",
    ) as HTMLElement | undefined;
    expect(unknown?.style.color).toBe("var(--ll-danger)");
    expect(container.querySelector("annotation")).toHaveTextContent("\\fracc{1}{2}");
  });
});

describe("normalizeMath", () => {
  it("converts every notation to the one remark-math reads", () => {
    expect(normalizeMath("a $x$ b")).toBe("a $$x$$ b");
    expect(normalizeMath("a \\(x\\) b")).toBe("a $$x$$ b");
    expect(normalizeMath("a \\[x\\] b")).toBe("a \n\n$$\nx\n$$\n\n b");
    expect(normalizeMath("$$\nx\n$$")).toBe("$$\nx\n$$");
    expect(normalizeMath("prix : 5 $")).toBe("prix : 5 $");
    expect(normalizeMath("\\$x\\$")).toBe("\\$x\\$");
  });
});

describe("stylesheet", () => {
  it("KaTeX's stylesheet is bundled and loads only local fonts", () => {
    const css = readFileSync(join(__dirname, "../src/index.css"), "utf8");
    expect(css).toContain('@import "katex/dist/katex.min.css";');
    const katex = readFileSync(join(__dirname, "../node_modules/katex/dist/katex.min.css"), "utf8");
    const urls = [...katex.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(/^fonts\//);
  });
});

describe("accessibility of formulas (axe-core)", () => {
  it.each(["light", "dark"])("%s theme", async (theme) => {
    document.documentElement.dataset.theme = theme;
    const container = show("Inline $E=mc^2$ et bloc :\n\n$$\n\\int_0^1 x\\,dx\n$$");
    const results = await axe.run(container, { resultTypes: ["violations"] });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
