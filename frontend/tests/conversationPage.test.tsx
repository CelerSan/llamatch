import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { captureImage } from "../src/artifacts/artifactExport.ts";
import { conversationPage } from "../src/export/conversationPage.tsx";
import { server } from "./server.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

vi.mock("../src/artifacts/libraries.ts", () => ({
  librariesFor: () => Promise.resolve([]),
  fontData: () => Promise.resolve("data:font/woff2;base64,AAAA"),
  readFont: () => Promise.resolve("data:font/woff2;base64,BBBB"),
}));
vi.mock("../src/artifacts/artifactExport.ts", async (original) => ({
  ...(await original<typeof import("../src/artifacts/artifactExport.ts")>()),
  captureImage: vi.fn(),
}));

const NOW = "2026-12-24T10:00:00Z";

function message(id: number, role: Message["role"], content: string, more: Partial<Message> = {}): Message {
  return {
    id, role, content,
    parent_id: id > 1 ? id - 1 : null,
    reasoning: null, provider_id: 1, provider_name: "Local", model: role === "assistant" ? "qwen" : null,
    status: "complete", metadata: {}, created_at: NOW, updated_at: NOW,
    sibling_count: 1, sibling_position: 1, sibling_ids: [id], attachments: [],
    ...more,
  };
}

const conversation = (messages: Message[], title = "Les lamas"): Conversation => ({
  id: "abcdefabcdef", title, created_at: NOW, updated_at: NOW,
  current_leaf_id: messages.at(-1)?.id ?? null, last_provider_id: 1, last_model: "qwen", messages,
});

/** The page as a browser reads it. */
async function open(messages: Message[], title?: string) {
  const html = await conversationPage(conversation(messages, title), new Date(NOW));
  return { html, page: new DOMParser().parseFromString(html, "text/html") };
}

/** Everything a browser would load by itself: none may be elsewhere. */
function loaded(html: string, page: Document) {
  const addresses = [...page.querySelectorAll("[src], [srcset], [poster], [data], link[href], use")].map(
    (e) => e.getAttribute("src") ?? e.getAttribute("href") ?? "",
  );
  const styles = [...page.querySelectorAll("style, [style]")]
    .map((e) => (e.tagName === "STYLE" ? e.textContent : e.getAttribute("style")) ?? "")
    .join("\n");
  addresses.push(...[...styles.matchAll(/url\(\s*["']?([^"')]*)/g)].map((m) => m[1]));
  expect(styles).not.toMatch(/@import/);
  expect(html).not.toMatch(/<(script|iframe|object|embed|link|base|form|button)\b/i);
  return addresses;
}

function artifact(id: string, type: string, content: string, title: string) {
  server.use(
    http.get(`*/api/artifacts/${id}`, ({ request }) =>
      HttpResponse.json({
        id, type, content, title,
        version: Number(new URL(request.url).searchParams.get("version")), latest_version: 3,
      }),
    ),
  );
}

beforeEach(() => {
  vi.mocked(captureImage).mockReset().mockResolvedValue({ data: PNG, width: 1440, height: 800 });
});

describe("a conversation as a web page (step 66)", () => {
  it("is a whole page that loads nothing and runs nothing", async () => {
    const { html, page } = await open([
      message(1, "user", "Montre <b>tout</b>"),
      message(
        2,
        "assistant",
        "# Titre\n\n**gras** et $$x^2$$\n\n```python\nprint('é')\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n" +
          "![photo](https://ailleurs.test/p.png) <script>alert(1)</script> [lien](javascript:alert(1))",
      ),
    ]);
    expect(html.startsWith("<!DOCTYPE html>\n<html lang=\"fr\"")).toBe(true);
    expect(page.querySelector("meta[charset]")).not.toBeNull();
    expect(page.querySelector("meta[http-equiv]")?.getAttribute("content")).toMatch(/^default-src 'none';/);
    const addresses = loaded(html, page);
    expect(addresses.length).toBeGreaterThan(1); // the fonts
    for (const address of addresses) expect(address).toMatch(/^data:/);
    expect(page.title).toBe("Les lamas");
    expect(page.querySelector(".bubble")?.textContent).toBe("Montre <b>tout</b>");
    expect(page.querySelector(".answer h1")?.textContent).toBe("Titre");
    expect(page.querySelector(".hljs-built_in")?.textContent).toBe("print");
    expect(page.querySelector(".code figcaption")?.textContent).toBe("python");
    expect(page.querySelector(".katex-html")).not.toBeNull();
    expect(html).toContain("url(data:font/woff2;base64,BBBB)"); // the fonts of the formulas
    expect(page.querySelectorAll("td")).toHaveLength(2);
    expect(page.querySelector('a[href^="https://ailleurs.test"]')?.textContent).toBe("photo");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("@media print");
  });

  it("escapes a title that looks like code", async () => {
    const { page } = await open([], "</title><script>alert(1)</script>");
    expect(page.querySelector("script")).toBeNull();
    expect(page.title).toBe("</title><script>alert(1)</script>");
  });

  it("leaves the formulas' fonts out when there is no formula", async () => {
    const { html } = await open([message(1, "user", "Bonjour")]);
    expect(html).not.toContain("KaTeX");
    expect(html).not.toContain("BBBB");
  });

  it("shows drawings as images, at the version the answer shows", async () => {
    artifact("art_chart", "chartjs", '{"type":"bar"}', "Ventes");
    artifact("art_page", "html", "<h1>Jeu</h1>", "Mon jeu");
    const { html, page } = await open([
      message(
        1,
        "assistant",
        "Voici\n[[artifact:art_chart:v2]]\n[[artifact:art_page:v1]]\n[[visual:Le_cycle]]\n<svg></svg>\n[[/visual]]\n" +
          '[[card:chart]]\n{"title":"Pluie","type":"bar","labels":["a"],"series":[{"name":"s","values":[1]}]}\n[[/card]]',
      ),
    ]);
    const images = [...page.querySelectorAll(".picture img")];
    expect(images.map((i) => i.getAttribute("alt"))).toEqual(["Ventes", "Mon jeu", "Le cycle", "Pluie"]);
    for (const image of images) expect(image.getAttribute("src")).toBe(PNG);
    expect(images[0].getAttribute("width")).toBe("720");
    expect(vi.mocked(captureImage).mock.calls.map((c) => c[0])).toEqual(["chartjs", "html", "svg", "chartjs"]);
    expect(html).not.toContain("[[");
  });

  it("writes the other artifacts, and the source of a drawing that fails", async () => {
    vi.mocked(captureImage).mockRejectedValue(new Error("timeout"));
    artifact("art_md", "markdown", "## Plan\n\n- un", "Notes");
    artifact("art_table", "table", "nom,age\nLola,3", "Troupeau");
    artifact("art_code", "code", "let a = 1;", "Script");
    artifact("art_bad", "mermaid", "flowchart LR\nA-->B", "Schéma");
    server.use(http.get("*/api/artifacts/art_gone", () => HttpResponse.json({ detail: "x" }, { status: 404 })));
    const { page } = await open([
      message(
        1,
        "assistant",
        ["md", "table", "code", "bad", "gone"].map((n) => `[[artifact:art_${n}:v1]]`).join("\n"),
      ),
    ]);
    expect(page.querySelector(".document h2")?.textContent).toBe("Plan");
    expect([...page.querySelectorAll("td")].map((c) => c.textContent)).toEqual(["Lola", "3"]);
    const code = [...page.querySelectorAll(".code pre")].map((c) => c.textContent);
    expect(code).toEqual(["let a = 1;", "flowchart LR\nA-->B"]);
    expect(page.querySelector(".note")?.textContent).toBe("Artefact introuvable");
  });

  it("does not trust what a frame hands over", async () => {
    vi.mocked(captureImage).mockResolvedValue({ data: "https://ailleurs.test/x.png", width: 2, height: 2 });
    artifact("art_page", "html", "<h1>Jeu</h1>", "Mon jeu");
    const { html, page } = await open([message(1, "assistant", "[[artifact:art_page:v1]]")]);
    expect(html).not.toContain("ailleurs.test");
    expect(page.querySelector(".code pre")?.textContent).toBe("<h1>Jeu</h1>");
  });

  it("keeps the files, the sources, the tools and the reasoning", async () => {
    server.use(
      http.get("*/api/attachments/5", () =>
        HttpResponse.arrayBuffer(new Uint8Array([1, 2, 3]).buffer, { headers: { "Content-Type": "image/png" } }),
      ),
    );
    const source = { n: 1, document_id: "doc", name: "guide.pdf", url: null, page: 3, heading: "", start: 0, text: "…", score: 1 };
    const { page } = await open([
      message(1, "user", "Regarde", {
        attachments: [
          { id: 5, filename: "photo.png", mime_type: "image/png", size: 3 },
          { id: 6, filename: "notes.pdf", mime_type: "application/pdf", size: 2048 },
        ],
      }),
      message(2, "assistant", "Le lama [1] marche.", {
        reasoning: "Je réfléchis.",
        status: "interrupted",
        metadata: {
          persona: { id: "p", name: "Berger" },
          sources: [source, { ...source, n: 2, name: "autre.pdf" }],
          tool_rounds: [
            { content: "Je calcule.", calls: [{ id: "c", name: "calculator", arguments: '{"a":1}', status: "success", result: "42" }] },
          ],
        },
      }),
    ]);
    expect(page.querySelector(".files img")?.getAttribute("src")).toBe("data:image/png;base64,AQID");
    expect(page.querySelector(".file")?.textContent).toBe("notes.pdf · PDF · 2 Ko");
    expect(page.querySelector(".author")?.textContent).toBe("Berger · qwen");
    const link = page.querySelector("a.citation");
    expect(page.querySelector(link!.getAttribute("href")!)?.textContent).toBe("[1] guide.pdf · Page 3");
    expect(page.querySelectorAll(".sources li")).toHaveLength(1); // only what is cited
    expect([...page.querySelectorAll("summary")].map((s) => s.textContent)).toEqual(["Réflexion", "calculator · réussi"]);
    expect(page.body.textContent).toContain("42");
    expect(page.querySelector(".note")?.textContent).toBe("Réponse interrompue");
  });
});
