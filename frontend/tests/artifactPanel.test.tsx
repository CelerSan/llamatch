import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArtifactDetail, ArtifactSummary } from "../src/api/artifacts.ts";
import type { Conversation, Message } from "../src/api/conversations.ts";
import {
  cleanSvg,
  FRAME_CSP,
  FRAME_URL,
  VEGA_CSP,
  frameDocument,
  readFrameMessage,
} from "../src/artifacts/frameDocument.ts";
import { FRAME_HEADERS } from "../src/artifacts/frameCsp.ts";
import { clampWidth, fitsBeside } from "../src/chat/artifactPanelWidth.ts";
import ArtifactFrame, { READY_TIMEOUT_MS } from "../src/chat/ArtifactFrame.tsx";
import { artifactFrameHeadersPlugin } from "../artifactFrameHeaders.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-12-08T10:00:00Z";

describe("the document of an artifact (step 35)", () => {
  it("starts with Llamatch's policy and reporter, the artifact after them", () => {
    const html = frameDocument("html", "<!DOCTYPE html><html><head><script>evil()</script></head><body>x</body></html>");
    const policy = html.indexOf('http-equiv="Content-Security-Policy"');
    expect(policy).toBeGreaterThan(0);
    expect(html.indexOf("evil()")).toBeGreaterThan(policy);
    expect(html.indexOf('type: "artifact:height"')).toBeLessThan(html.indexOf("evil()"));
    expect(html).toContain(`content="${FRAME_CSP.replace(/'/g, "'")}"`);
  });

  it("the policy lets nothing in or out", () => {
    expect(FRAME_CSP).toMatch(/^default-src 'none'; script-src 'unsafe-inline'; /);
    for (const rule of ["connect-src 'none'", "form-action 'none'", "frame-src 'none'", "base-uri 'none'"])
      expect(FRAME_CSP).toContain(rule);
    expect(FRAME_CSP).not.toMatch(/https?:|'self'|\*/);
    // The frame page's header is the widest policy (Vega-Lite's); each document narrows it.
    expect(FRAME_HEADERS["Content-Security-Policy"]).toBe(`${VEGA_CSP}; frame-ancestors 'self'`);
    expect(FRAME_HEADERS["X-Frame-Options"]).toBe("SAMEORIGIN");
  });

  it("an SVG is cleaned of its scripts, event handlers and outside links", () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><circle r="5" onload="alert(1)"/><script>alert(2)</script>' +
      '<a href="javascript:alert(3)"><text>lien</text></a><foreignObject><iframe src="https://x"></iframe></foreignObject></svg>';
    const clean = cleanSvg(svg);
    expect(clean).toContain("<circle");
    expect(clean).not.toMatch(/script|onload|javascript:|iframe|alert/i);
    const page = frameDocument("svg", svg);
    expect(page).not.toContain("alert(");
    expect(page).toContain("<circle");
  });

  it("only a few messages are accepted from a frame, checked field by field", () => {
    expect(readFrameMessage({ type: "artifact:ready" })).toEqual({ type: "artifact:ready" });
    expect(readFrameMessage({ type: "artifact:height", height: 120.4 })).toEqual({
      type: "artifact:height",
      height: 120,
    });
    expect(readFrameMessage({ type: "artifact:height", height: "120" })).toBeNull();
    expect(readFrameMessage({ type: "artifact:error", message: "x".repeat(900) })).toMatchObject({
      message: "x".repeat(500),
    });
    for (const bad of [null, "artifact:ready", { type: "artifact:navigate", url: "/admin" }])
      expect(readFrameMessage(bad)).toBeNull();
  });
});

describe("the artifact frame (step 35)", () => {
  it("is sandboxed without same origin, loads the frame page, gets the document by message", async () => {
    render(<ArtifactFrame type="html" content="<h1>Bonjour</h1>" title="Page" fitContent />);
    // Created once the font is read (step 36).
    const frame = (await screen.findByTitle("Aperçu : Page")) as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe(FRAME_URL);
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");

    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    // A message from another window is ignored.
    fireEvent(window, new MessageEvent("message", { data: { type: "artifact:ready" }, source: window }));
    expect(post).not.toHaveBeenCalled();
    fireEvent(
      window,
      new MessageEvent("message", { data: { type: "artifact:ready" }, source: frame.contentWindow }),
    );
    expect(post).toHaveBeenCalledTimes(1);
    const [sent, target] = post.mock.calls[0] as unknown as [{ type: string; html: string }, string];
    expect(sent.type).toBe("artifact:render");
    expect(sent.html).toContain("<h1>Bonjour</h1>");
    expect(target).toBe("*");

    // Its height follows the content (inline), within bounds; errors are shown.
    fireEvent(
      window,
      new MessageEvent("message", { data: { type: "artifact:height", height: 5000 }, source: frame.contentWindow }),
    );
    await waitFor(() => expect(frame.style.height).toBe("600px"));
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "artifact:error", message: "x is not defined" },
        source: frame.contentWindow,
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("x is not defined");
  });

  it("a frame that never says it is ready (blocked by an extension) is reported", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<ArtifactFrame type="html" content="<p>x</p>" title="Page" />);
      await screen.findByTitle("Aperçu : Page");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + 10);
      expect(await screen.findByRole("alert")).toHaveTextContent("bloque le cadre isolé");
      // It comes after all: the message goes away.
      const frame = screen.getByTitle("Aperçu : Page") as HTMLIFrameElement;
      fireEvent(
        window,
        new MessageEvent("message", { data: { type: "artifact:ready" }, source: frame.contentWindow }),
      );
      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    } finally {
      vi.useRealTimers();
    }
  });

  it("the development server gives the frame page its own headers", () => {
    const headers: Record<string, string> = {};
    let middleware: ((req: { url: string }, res: unknown, next: () => void) => void) | undefined;
    const plugin = artifactFrameHeadersPlugin();
    (plugin.configureServer as (s: unknown) => void)({
      middlewares: { use: (fn: typeof middleware) => (middleware = fn) },
    });
    const res = { setHeader: (name: string, value: string) => (headers[name] = value) };
    const next = vi.fn();
    middleware!({ url: "/index.html" }, res, next);
    expect(headers).toEqual({});
    middleware!({ url: `${FRAME_URL}?v=1` }, res, next);
    expect(headers).toEqual(FRAME_HEADERS);
    expect(next).toHaveBeenCalledTimes(2);
  });
});

function message(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-artifact",
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [],
    attachments: [],
    ...fields,
  };
}

const SUMMARY: ArtifactSummary = {
  id: "art_a1b2c3",
  conversation_id: "7",
  type: "html",
  title: "Page de bienvenue",
  latest_version: 2,
  incomplete_versions: [],
  created_at: NOW,
  updated_at: NOW,
};

function detail(version: number): ArtifactDetail {
  return {
    ...SUMMARY,
    version,
    content: `<h1>Version ${version}</h1>`,
    author: "llm",
    message_id: 2,
    version_created_at: NOW,
  };
}

function backend() {
  const asked: (string | null)[] = [];
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Artefacts",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: [
          message({ id: 1, role: "user", content: "crée" }),
          message({ id: 2, role: "assistant", parent_id: 1, content: "Voici.\n\n[[artifact:art_a1b2c3:v2]]" }),
        ],
      } satisfies Conversation),
    ),
    http.get("*/api/conversations/7/artifacts", () => HttpResponse.json([SUMMARY])),
    http.get("*/api/artifacts/art_a1b2c3", ({ request }) => {
      const version = new URL(request.url).searchParams.get("version");
      asked.push(version);
      return HttpResponse.json(detail(Number(version ?? 2)));
    }),
    http.get("*/api/artifacts/art_a1b2c3/versions", () =>
      HttpResponse.json([
        { number: 1, author: "llm", message_id: 1, size: 20, created_at: NOW },
        { number: 2, author: "llm", message_id: 2, size: 20, created_at: NOW },
      ]),
    ),
  );
  return asked;
}

describe("the artifact panel (step 35)", () => {
  it("a click on the card opens the panel: preview, code, versions, close", async () => {
    const user = userEvent.setup();
    const asked = backend();
    renderAppAt("/c/7");
    await user.click(await screen.findByRole("button", { name: "Ouvrir Page de bienvenue" }));
    const panel = await screen.findByRole("complementary", { name: "Artefact : Page de bienvenue" });
    expect(within(panel).getByText("Page HTML · art_a1b2c3")).toBeInTheDocument();
    const frame = await within(panel).findByTitle("Aperçu : Page de bienvenue");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    expect(screen.getByRole("button", { name: "Ouvrir Page de bienvenue" })).toHaveAttribute("aria-pressed", "true");

    await user.click(within(panel).getByRole("radio", { name: "Code" }));
    // The code is coloured (split into spans): read the whole block.
    await waitFor(() => expect(panel.querySelector("pre")?.textContent).toContain("<h1>Version 2</h1>"));
    expect(within(panel).queryByTitle(/Aperçu/)).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Copier" })).toBeInTheDocument();

    const select = within(panel).getByRole("combobox", { name: "Version affichée" });
    expect(select).toHaveValue("2");
    await user.selectOptions(select, "1");
    await waitFor(() => expect(panel.querySelector("pre")?.textContent).toContain("<h1>Version 1</h1>"));
    expect(asked).toContain("1");

    await user.click(within(panel).getByRole("button", { name: "Fermer l’artefact" }));
    expect(screen.queryByRole("complementary", { name: /Artefact/ })).not.toBeInTheDocument();
  });

  it("Escape in the panel closes it; the separator resizes it with the keyboard", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/c/7");
    await user.click(await screen.findByRole("button", { name: "Ouvrir Page de bienvenue" }));
    const panel = await screen.findByRole("complementary", { name: "Artefact : Page de bienvenue" });
    const handle = within(panel).getByRole("separator", { name: "Largeur du panneau" });
    const before = Number(handle.getAttribute("aria-valuenow"));
    handle.focus();
    await user.keyboard("{ArrowLeft}");
    expect(Number(handle.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(before);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: /Artefact/ })).not.toBeInTheDocument();
  });

  it("« Afficher ici » shows the preview of this version in the thread", async () => {
    const user = userEvent.setup();
    const asked = backend();
    renderAppAt("/c/7");
    const card = await screen.findByRole("group", { name: "Artefact : Page de bienvenue" });
    await user.click(within(card).getByRole("button", { name: "Afficher ici" }));
    const frame = await within(card).findByTitle("Aperçu : Page de bienvenue");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    expect(asked).toContain("2");
    await user.click(within(card).getByRole("button", { name: "Masquer" }));
    expect(within(card).queryByTitle(/Aperçu/)).not.toBeInTheDocument();
  });
});

describe("room for the conversation beside an artifact (U31)", () => {
  /** A window of this width: media queries and the page (the window without the sidebar). */
  function windowOf(width: number) {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? -1),
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() =>
      screen.queryByRole("button", { name: "Replier la barre latérale" }) ? width - 272 : width - 56,
    );
  }
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  async function openPanel(user: ReturnType<typeof userEvent.setup>) {
    backend();
    renderAppAt("/c/7");
    await user.click(await screen.findByRole("button", { name: "Ouvrir Page de bienvenue" }));
    return screen.findByRole("complementary", { name: "Artefact : Page de bienvenue" });
  }

  it("keeps 400 px for the conversation, whatever width was remembered", () => {
    expect(clampWidth(560, 1208)).toBe(560);
    expect(clampWidth(900, 968)).toBe(568);
    expect(clampWidth(100, 968)).toBe(320);
    expect(fitsBeside(720)).toBe(true);
    expect(fitsBeside(719)).toBe(false);
  });

  it("folds the sidebar while the artifact is open, without remembering it", async () => {
    const user = userEvent.setup();
    windowOf(1024);
    const panel = await openPanel(user);
    const open = await screen.findByRole("button", { name: "Ouvrir la barre latérale" });
    expect(window.localStorage.getItem("llamatch.sidebar-collapsed")).toBeNull();
    expect(within(panel).getByRole("separator")).toBeInTheDocument();

    // The user may open it again…
    await user.click(open);
    expect(await screen.findByRole("button", { name: "Replier la barre latérale" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Replier la barre latérale" }));
    expect(window.localStorage.getItem("llamatch.sidebar-collapsed")).toBeNull();

    // …and it comes back with the end of the artifact.
    await user.click(within(panel).getByRole("button", { name: "Fermer l’artefact" }));
    expect(await screen.findByRole("button", { name: "Replier la barre latérale" })).toBeInTheDocument();
  });

  it("leaves the sidebar alone in a wide window", async () => {
    windowOf(1440);
    await openPanel(userEvent.setup());
    expect(screen.getByRole("button", { name: "Replier la barre latérale" })).toBeInTheDocument();
  });

  it("covers the conversation when both do not fit; asking for a change shows the input again", async () => {
    const user = userEvent.setup();
    windowOf(770);
    const panel = await openPanel(user);
    await waitFor(() => expect(within(panel).queryByRole("separator")).not.toBeInTheDocument());
    expect(panel.style.width).toBe("");
    await user.click(within(panel).getByRole("button", { name: "Demander une modification" }));
    expect(screen.queryByRole("complementary", { name: /Artefact/ })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("@art_a1b2c3 ");
  });
});
