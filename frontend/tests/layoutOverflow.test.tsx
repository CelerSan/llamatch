import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

/**
 * Regression (page scrolling beyond the screen on long conversations): screen-reader texts
 * ("sr-only") and KaTeX's hidden MathML are absolutely positioned. Inside a scrolling area that
 * is not a positioning context, the browser places them against the page, below the screen,
 * which made the whole page scrollable. jsdom has no layout, so these tests check the rule that
 * prevents it rather than measuring heights.
 */

const NOW = "2026-11-20T10:00:00Z";

function message(id: number, role: "user" | "assistant", content: string): Message {
  return {
    id,
    role,
    content,
    parent_id: id > 1 ? id - 1 : null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-echo",
    status: "complete",
    metadata: { prompt_tokens: 10, first_token_ms: 100, completion_tokens: 5, duration_ms: 300 },
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [id],
    attachments: [],
  };
}

function longConversation() {
  const messages: Message[] = [];
  for (let i = 1; i <= 90; i += 2) {
    messages.push(message(i, "user", `question ${i}`));
    messages.push(message(i + 1, "assistant", `Réponse ${i} avec une formule $E=mc^2$.`));
  }
  server.use(
    http.get("*/api/conversations/27", () =>
      HttpResponse.json({
        id: "27",
        title: "Longue",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages,
      } satisfies Conversation),
    ),
  );
}

describe("the page itself never scrolls", () => {
  it("the app frame is exactly the screen's height and clips what overflows", async () => {
    longConversation();
    renderAppAt("/c/27");
    await screen.findByText("question 39");
    const frame = screen.getByTestId("app-frame");
    expect(frame.className).toMatch(/\bh-dvh\b/);
    expect(frame.className).toMatch(/\boverflow-hidden\b/);
    expect(frame.className).toMatch(/\brelative\b/);
  });

  it("every scrolling area is a positioning context", async () => {
    longConversation();
    renderAppAt("/c/27");
    await screen.findByText("question 39");
    const scrolling = [...document.querySelectorAll<HTMLElement>("[class*='overflow-y-auto']")];
    expect(scrolling.length).toBeGreaterThanOrEqual(3); // conversations, page, thread
    for (const area of scrolling) {
      expect(area.className, area.outerHTML.slice(0, 120)).toMatch(/\brelative\b/);
    }
  });

  it("every absolutely positioned hidden text stays inside a scrolling area or the frame", async () => {
    longConversation();
    renderAppAt("/c/27");
    await screen.findByText("question 39");
    const hidden = [...document.querySelectorAll<HTMLElement>(".sr-only, .katex-mathml")];
    expect(hidden.length).toBeGreaterThan(40);
    const frame = screen.getByTestId("app-frame");
    let insideThread = 0;
    for (const element of hidden) {
      if (!frame.contains(element)) continue; // floating layers (tooltips, toasts) live outside
      // The scrolling area holding it must be its positioning context.
      const area = element.closest<HTMLElement>("[class*='overflow-y-auto']");
      if (!area) continue; // not in a scrolling area: positioned against the fixed frame
      insideThread += 1;
      expect(area.className, element.outerHTML.slice(0, 80)).toMatch(/\brelative\b/);
    }
    expect(insideThread).toBeGreaterThan(40);
  });
});
