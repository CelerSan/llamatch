import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { ArtifactDetail } from "../src/api/artifacts.ts";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { frameDocument, MAX_PROMPT_CHARS, readFrameMessage } from "../src/artifacts/frameDocument.ts";
import { splitVisuals, visualType, withoutVisuals } from "../src/artifacts/visualText.ts";
import ArtifactFrame, { PROMPT_INTERVAL_MS } from "../src/chat/ArtifactFrame.tsx";
import { renderAppAt, PLUS } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-12-09T10:00:00Z";
/** A click in a frame gives it the focus. */
function clickIn(frame: HTMLIFrameElement) {
  frame.focus();
}

/** A click elsewhere takes the focus away (jsdom cannot blur a frame). */
function clickElsewhere() {
  const button = document.createElement("button");
  document.body.append(button);
  button.focus();
  button.remove();
}

const SVG = '<svg viewBox="0 0 10 10"><circle r="4"/></svg>';
const ANSWER = `Le cycle :\n\n[[visual:cycle_de_l_eau]]\n${SVG}\n[[/visual]]\n\nFin.`;

describe("visuals in the answer's text (step 36a)", () => {
  it("are cut out in order: finished, being written, incomplete", () => {
    expect(splitVisuals(ANSWER)).toEqual([
      { kind: "text", text: "Le cycle :\n\n" },
      { kind: "visual", title: "cycle_de_l_eau", content: SVG, state: "done" },
      { kind: "text", text: "\n\nFin." },
    ]);
    expect(splitVisuals("Avant\n[[visual:x]]\n<svg")).toEqual([
      { kind: "text", text: "Avant\n" },
      { kind: "visual", title: "x", content: "<svg", state: "writing" },
    ]);
    expect(splitVisuals("Avant\n[[visual:sch")).toEqual([
      { kind: "text", text: "Avant\n" },
      { kind: "visual", title: "sch", content: "", state: "writing" },
    ]);
    expect(splitVisuals("[[visual:a]]\n<p>1</p>\n[[/visual:incomplete]]\n[[visual:b]]\n<p>2</p>\n[[/visual]]")).toEqual([
      { kind: "visual", title: "a", content: "<p>1</p>", state: "incomplete" },
      { kind: "text", text: "\n" },
      { kind: "visual", title: "b", content: "<p>2</p>", state: "done" },
    ]);
    // Only at the start of a line: elsewhere it is text.
    expect(splitVisuals("voir [[visual:x]]\nok")).toEqual([{ kind: "text", text: "voir [[visual:x]]\nok" }]);
  });

  it("are drawn as SVG, Mermaid or HTML, and copied as their title", () => {
    expect(visualType("  <svg>")).toBe("svg");
    expect(visualType("flowchart LR\n a-->b")).toBe("mermaid");
    expect(visualType('<div id="w"></div><script>1</script>')).toBe("html");
    expect(withoutVisuals(ANSWER)).toBe("Le cycle :\n\n« cycle de l eau »\n\nFin.");
  });

  it("sendPrompt exists only in visuals; its questions are checked", () => {
    expect(frameDocument("html", "<p>x</p>", { bridge: true })).toContain("window.sendPrompt");
    expect(frameDocument("html", "<p>x</p>")).not.toContain("sendPrompt");
    expect(readFrameMessage({ type: "artifact:prompt", text: "  Pourquoi ?  " })).toEqual({
      type: "artifact:prompt",
      text: "Pourquoi ?",
    });
    expect(readFrameMessage({ type: "artifact:prompt", text: "x".repeat(MAX_PROMPT_CHARS + 1) })).toBeNull();
    expect(readFrameMessage({ type: "artifact:prompt", text: 42 })).toBeNull();
    expect(readFrameMessage({ type: "artifact:prompt", text: "   " })).toBeNull();
  });
});

describe("questions sent by a visual (step 36a)", () => {
  async function frame(onPrompt?: (text: string) => void) {
    render(<ArtifactFrame type="html" content="<button>?</button>" title="Widget" fitContent onPrompt={onPrompt} />);
    return (await screen.findByTitle("Aperçu : Widget")) as HTMLIFrameElement;
  }
  const ask = (frame: HTMLIFrameElement, text: string, source: unknown = frame.contentWindow) =>
    fireEvent(window, new MessageEvent("message", { data: { type: "artifact:prompt", text }, source: source as Window }));

  it("are taken only after a click in the frame, once per click", async () => {
    const onPrompt = vi.fn();
    const shown = await frame(onPrompt);
    ask(shown, "Sans clic ?");
    expect(onPrompt).not.toHaveBeenCalled(); // the frame never got the focus
    clickIn(shown);
    ask(shown, "Pourquoi ?", window); // from another window
    expect(onPrompt).not.toHaveBeenCalled();
    ask(shown, "Pourquoi ?");
    expect(onPrompt).toHaveBeenCalledWith("Pourquoi ?");
    ask(shown, "Encore ?"); // the click is used up
    expect(onPrompt).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, PROMPT_INTERVAL_MS + 10));
    ask(shown, "Encore ?"); // still the same click
    expect(onPrompt).toHaveBeenCalledTimes(1);
  });

  it("are ignored from a frame without sendPrompt (an artifact)", async () => {
    const shown = await frame();
    clickIn(shown);
    expect(() => ask(shown, "Pourquoi ?")).not.toThrow();
  });

  it("not too often", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const onPrompt = vi.fn();
      const shown = await frame(onPrompt);
      clickIn(shown);
      ask(shown, "Un");
      clickElsewhere();
      clickIn(shown);
      ask(shown, "Deux"); // a new click, but at once: refused
      expect(onPrompt.mock.calls).toEqual([["Un"]]);
      await vi.advanceTimersByTimeAsync(PROMPT_INTERVAL_MS + 10);
      clickElsewhere();
      clickIn(shown);
      ask(shown, "Trois");
      expect(onPrompt.mock.calls).toEqual([["Un"], ["Trois"]]);
    } finally {
      vi.useRealTimers();
    }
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

function sse(event: string, data: object) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function backend(content: string, extra: Partial<Conversation> = {}) {
  const state = { posted: [] as Record<string, unknown>[], created: [] as object[] };
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Visuels",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: 2,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: [
          message({ id: 1, role: "user", content: "#widget" }),
          message({ id: 2, role: "assistant", parent_id: 1, content }),
        ],
        ...extra,
      } satisfies Conversation),
    ),
    http.post("*/api/conversations/7/messages", async ({ request }) => {
      state.posted.push((await request.json()) as Record<string, unknown>);
      return new HttpResponse(
        [
          sse("user_message", { id: 10, parent_id: 2 }),
          sse("assistant_start", { id: 11, parent_id: 10, provider_id: 3, model: "fake-echo" }),
          sse("content_delta", { text: "Bonne question." }),
          sse("assistant_end", { id: 11, status: "complete", metadata: {} }),
        ].join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }),
    http.post("*/api/conversations/7/artifacts", async ({ request }) => {
      const body = (await request.json()) as { type: ArtifactDetail["type"]; title: string; content: string };
      state.created.push(body);
      return HttpResponse.json(
        {
          id: "art_vis001",
          conversation_id: "7",
          type: body.type,
          title: body.title,
          latest_version: 1,
          incomplete_versions: [],
          created_at: NOW,
          updated_at: NOW,
          version: 1,
          content: body.content,
          author: "user",
          message_id: null,
          version_created_at: NOW,
        } satisfies ArtifactDetail,
        { status: 201 },
      );
    }),
  );
  return state;
}

describe("visuals in the thread (step 36a)", () => {
  it("are drawn in place, in an isolated frame, with the text around them", async () => {
    backend(ANSWER);
    renderAppAt("/c/7");
    const figure = await screen.findByRole("figure", { name: "Visuel : cycle de l eau" });
    const shown = await within(figure).findByTitle("Aperçu : cycle de l eau");
    expect(shown).toHaveAttribute("sandbox", "allow-scripts");
    expect(screen.getByText("Le cycle :")).toBeInTheDocument();
    expect(screen.getByText("Fin.")).toBeInTheDocument();
    expect(screen.queryByText(/\[\[visual/)).not.toBeInTheDocument();
  });

  it("one being written is announced; a cut one says so", async () => {
    backend("Voici.\n\n[[visual:schema]]\n<svg");
    const first = renderAppAt("/c/7");
    expect(await screen.findByText("Préparation du visuel « schema »…")).toBeInTheDocument();
    first.unmount();
    backend("[[visual:schema]]\n<svg></svg>\n[[/visual:incomplete]]");
    renderAppAt("/c/7");
    expect(await screen.findByText("Visuel incomplet : la réponse s'est arrêtée avant sa fin.")).toBeInTheDocument();
  });

  it("a sendPrompt question is sent and shown as the user's message", async () => {
    const state = backend(ANSWER);
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    const shown = (await screen.findByTitle("Aperçu : cycle de l eau")) as HTMLIFrameElement;
    clickIn(shown);
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "artifact:prompt", text: "Comment augmenter la recette ?" },
        source: shown.contentWindow,
      }),
    );
    await waitFor(() => expect(state.posted[0]).toMatchObject({ content: "Comment augmenter la recette ?" }));
    expect(await screen.findByText("Comment augmenter la recette ?")).toBeInTheDocument();
    expect(await screen.findByText("Bonne question.")).toBeInTheDocument();
  });

  it("« Ouvrir comme artefact » keeps it as an artifact and opens it", async () => {
    const user = userEvent.setup();
    const state = backend(ANSWER);
    server.use(
      http.get("*/api/artifacts/art_vis001", () =>
        HttpResponse.json({
          id: "art_vis001",
          conversation_id: "7",
          type: "svg",
          title: "cycle de l eau",
          latest_version: 1,
          incomplete_versions: [],
          created_at: NOW,
          updated_at: NOW,
          version: 1,
          content: SVG,
          author: "user",
          message_id: null,
          version_created_at: NOW,
        } satisfies ArtifactDetail),
      ),
      http.get("*/api/artifacts/art_vis001/versions", () =>
        HttpResponse.json([{ number: 1, author: "user", message_id: null, size: 10, created_at: NOW }]),
      ),
    );
    renderAppAt("/c/7");
    await user.click(await screen.findByRole("button", { name: "Ouvrir comme artefact" }));
    await waitFor(() => expect(state.created[0]).toEqual({ type: "svg", title: "cycle de l eau", content: SVG }));
    expect(await screen.findByRole("complementary", { name: "Artefact : cycle de l eau" })).toBeInTheDocument();
  });

  it("the « Visuels » switch shows the conversation's choice and is sent with the next message", async () => {
    const user = userEvent.setup();
    const state = backend("Bonjour.", { visuals_enabled: false });
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.click(await screen.findByRole("button", { name: PLUS }));
    const toggle = await screen.findByRole("switch", { name: "Visuels" });
    await waitFor(() => expect(toggle).not.toBeChecked());
    await user.click(toggle);
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(state.posted[0]).toMatchObject({ visuals: true }));
  });
});
