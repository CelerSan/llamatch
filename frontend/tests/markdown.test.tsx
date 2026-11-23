import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import Markdown from "../src/chat/markdown/Markdown.tsx";
import ToastProvider from "../src/components/ui/ToastProvider.tsx";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

function show(markdown: string) {
  return render(
    <ToastProvider>
      <main>
        <Markdown>{markdown}</Markdown>
      </main>
    </ToastProvider>,
  );
}

const SAMPLE = `# Titre

Du **gras**, de l'*italique*, du ~~barré~~ et du \`code en ligne\`.

- [x] fait
- [ ] à faire

| Modèle | Taille |
|---|---:|
| Qwen | 35B |
| fake-echo | 0 |

\`\`\`python
def bonjour(nom: str) -> str:
    return f"Bonjour {nom} !"
\`\`\`

> Une citation.
`;

afterEach(() => {
  delete document.documentElement.dataset.theme;
});

describe("Markdown answers", () => {
  it("a Markdown table produces a <table>", () => {
    const { container } = show(SAMPLE);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Modèle",
      "Taille",
    ]);
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(container.querySelector(".table-wrapper > table")).not.toBeNull();
  });

  it("titles, emphasis, strikethrough, task lists and quotes", () => {
    const { container } = show(SAMPLE);
    expect(screen.getByRole("heading", { level: 1, name: "Titre" })).toBeInTheDocument();
    expect(container.querySelector("strong")).toHaveTextContent("gras");
    expect(container.querySelector("em")).toHaveTextContent("italique");
    expect(container.querySelector("del")).toHaveTextContent("barré");
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false]);
    expect(boxes[0]).toBeDisabled();
    expect(boxes.map((b) => b.getAttribute("aria-label"))).toEqual(["Tâche faite", "Tâche à faire"]);
    expect(container.querySelector("blockquote")).toHaveTextContent("Une citation.");
    expect(container.querySelector(":not(pre) > code")).toHaveTextContent("code en ligne");
  });

  it("a ```python block is coloured, named, and has a Copy button", async () => {
    const user = userEvent.setup();
    const { container } = show(SAMPLE);
    const block = container.querySelector(".code-block") as HTMLElement;
    expect(within(block).getByText("python")).toBeInTheDocument();
    const keyword = block.querySelector("pre code .hljs-keyword");
    expect(keyword).toHaveTextContent("def");
    expect(block.querySelector(".hljs-string")).not.toBeNull();

    await user.click(within(block).getByRole("button", { name: "Copier" }));
    expect(await navigator.clipboard.readText()).toBe(
      'def bonjour(nom: str) -> str:\n    return f"Bonjour {nom} !"',
    );
    expect(within(block).getByRole("button", { name: "Copié" })).toBeInTheDocument();
  });

  it("a block without language is still a code block", () => {
    const { container } = show("```\nbrut\n```");
    expect(container.querySelector(".code-block")).toHaveTextContent("texte");
    expect(container.querySelector("pre")).toHaveTextContent("brut");
  });

  it("an unclosed code block (while the answer streams) is already shown as code", () => {
    const { container } = show("Voici :\n\n```js\nconst x = 1;\nconsole.log(");
    expect(container.querySelector(".code-block pre")?.textContent).toBe("const x = 1;\nconsole.log(\n");
    expect(container.querySelector(".code-block")).toHaveTextContent("js");
  });
});

describe("safety", () => {
  it("<script> in an answer is shown as text, never run", () => {
    const { container } = show("Avant <script>alert(1)</script> après\n\n<script>alert(2)</script>");
    expect(container.querySelector("script")).toBeNull();
    expect(container).toHaveTextContent("Avant <script>alert(1)</script> après");
    expect(container).toHaveTextContent("<script>alert(2)</script>");
  });

  it("no HTML element or event handler can be injected", () => {
    const { container } = show(
      '<img src="x" onerror="alert(1)">\n\n<iframe src="https://example.com"></iframe>\n\n<a href="#" onclick="alert(1)">clic</a>',
    );
    expect(container.querySelector("img, iframe, [onerror], [onclick]")).toBeNull();
    expect(container).toHaveTextContent('<img src="x" onerror="alert(1)">');
  });

  it("an outside image is never loaded: it becomes a link naming its site (step 33b)", () => {
    const { container } = show(
      "Voici ![graphique](https://attaquant.example/p.png?d=secret) et ![](//autre.example/x.png) " +
        "et ![relative](image.png)",
    );
    expect(container.querySelector("img")).toBeNull();
    const link = screen.getByRole("link", { name: /Image externe « graphique » : attaquant\.example/ });
    expect(link).toHaveAttribute("href", "https://attaquant.example/p.png?d=secret");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(/Image externe : autre\.example/)).toBeInTheDocument();
    expect(screen.getByText("Image externe « relative »")).not.toHaveAttribute("href");
  });

  it("an image of Llamatch itself is shown (step 33b)", () => {
    const { container } = show("![photo](/api/attachments/3)");
    const images = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(images).toEqual(["/api/attachments/3"]);
  });

  it("javascript: links are neutralised", () => {
    show("[piège](javascript:alert(1))");
    const link = screen.getByText("piège").closest("a");
    expect(link?.getAttribute("href") ?? "").not.toMatch(/javascript/i);
  });

  it("external links open in a new tab without access to Llamatch", () => {
    show("[site](https://example.com) et [ici](/c/1)");
    const external = screen.getByRole("link", { name: "site" });
    expect(external).toHaveAttribute("target", "_blank");
    expect(external).toHaveAttribute("rel", "noopener noreferrer");
    const internal = screen.getByRole("link", { name: "ici" });
    expect(internal).not.toHaveAttribute("target");
  });
});

describe("in the conversation", () => {
  it("answers are rendered as Markdown, user messages stay plain text", async () => {
    const NOW = "2026-11-19T10:00:00Z";
    const base = {
      reasoning: null,
      provider_id: 3,
      model: "fake-echo",
      status: "complete",
      metadata: {},
      created_at: NOW,
      updated_at: NOW,
      sibling_count: 1,
      sibling_position: 1,
      sibling_ids: [],
      attachments: [],
    };
    server.use(
      http.get("*/api/conversations/5", () =>
        HttpResponse.json({
          id: 5,
          title: "Markdown",
          created_at: NOW,
          updated_at: NOW,
          current_leaf_id: 2,
          messages: [
            { ...base, id: 1, parent_id: null, role: "user", content: "# pas un titre" },
            { ...base, id: 2, parent_id: 1, role: "assistant", content: "## Un titre\n\n| a |\n|---|\n| 1 |" },
          ],
        }),
      ),
    );
    renderAppAt("/c/5");
    expect(await screen.findByRole("heading", { level: 2, name: "Un titre" })).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("# pas un titre")).toHaveAttribute("data-role", "user");
  });
});

describe("accessibility of rendered answers (axe-core)", () => {
  it.each(["light", "dark"])("%s theme", async (theme) => {
    document.documentElement.dataset.theme = theme;
    const { container } = show(SAMPLE + "\n[site](https://example.com)");
    const results = await axe.run(container, { resultTypes: ["violations"] });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
