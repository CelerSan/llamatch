import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { ConversationSummary, Message } from "../src/api/conversations.ts";
import { markWords, matches, searchWords } from "../src/layout/titleSearch.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = new Date().toISOString();
const LIST: ConversationSummary[] = [
  { id: "1", title: "Tri en Python", created_at: NOW, updated_at: NOW },
  { id: "2", title: "Recette", created_at: NOW, updated_at: NOW, pinned: false },
];

function message(id: number, content: string, parent_id: number | null = null): Message {
  return {
    id,
    parent_id,
    role: parent_id === null ? "user" : "assistant",
    content,
    reasoning: null,
    provider_id: null,
    provider_name: null,
    model: null,
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [id],
    attachments: [],
  };
}

/** Conversation 2 shows the branch of message 12; message 13 is on another one. */
function backend() {
  const state = { searched: [] as string[], patched: [] as unknown[] };
  let list = LIST;
  let shown = [message(11, "Question"), message(12, "Une panne du réseau", 11)];
  const detail = (id: unknown) => ({
    ...list.find((c) => c.id === id),
    current_leaf_id: 12,
    last_provider_id: null,
    last_model: null,
    messages: id === "2" ? shown : [],
  });
  server.use(
    http.get("*/api/conversations", () => HttpResponse.json(list)),
    http.get("*/api/conversations/:id", ({ params }) => HttpResponse.json(detail(params.id))),
    http.patch("*/api/conversations/:id", async ({ params, request }) => {
      const body = (await request.json()) as { current_leaf_id?: number; pinned?: boolean };
      state.patched.push(body);
      if (body.current_leaf_id) shown = [message(11, "Question"), message(13, "Autre réponse", 11)];
      if (body.pinned !== undefined) list = list.map((c) => (c.id === params.id ? { ...c, pinned: body.pinned } : c));
      return HttpResponse.json(detail(params.id));
    }),
    http.post("*/api/search", async ({ request }) => {
      const { query } = (await request.json()) as { query: string };
      state.searched.push(query);
      if (query !== "reseau" && query !== "autre") return HttpResponse.json([]);
      return HttpResponse.json([
        {
          conversation: list[1],
          message_id: query === "reseau" ? 12 : 13,
          excerpt: [
            { text: "Une panne du ", match: false },
            { text: "réseau", match: true },
          ],
        },
      ]);
    }),
  );
  return state;
}

async function search(words: string) {
  const user = userEvent.setup();
  renderAppAt("/");
  await screen.findByRole("link", { name: "Recette" });
  await user.keyboard("{Control>}k{/Control}");
  const dialog = await screen.findByRole("dialog", { name: "Rechercher une conversation" });
  await user.keyboard(words);
  return { user, dialog };
}

describe("search in titles", () => {
  it("ignores case and accents, even inside a word", () => {
    expect(matches("Le RÉSEAU local", searchWords("seau LOC"))).toBe(true);
    expect(matches("Le réseau", searchWords("réseau local"))).toBe(false);
  });

  it("marks the words where they are, accents kept", () => {
    expect(markWords("L'été à Égypte", searchWords("ete egy"))).toEqual([
      { text: "L'", match: false },
      { text: "été", match: true },
      { text: " à ", match: false },
      { text: "Égy", match: true },
      { text: "pte", match: false },
    ]);
    expect(markWords("Rien", [])).toEqual([{ text: "Rien", match: false }]);
  });
});

describe("search in messages", () => {
  it("shows the excerpt highlighted, then opens the conversation on the message", async () => {
    const state = backend();
    const { user, dialog } = await search("reseau");
    const option = await within(dialog).findByRole("option");
    expect(option).toHaveTextContent("RecetteUne panne du réseau");
    expect(within(option).getByText("réseau").tagName).toBe("MARK");
    expect(state.searched).toEqual(["reseau"]); // not at every key
    await user.click(option);
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/\/c\/2$/));
    const article = await screen.findByRole("article");
    await waitFor(() => expect(article.parentElement).toHaveClass("outline-accent"));
    expect(state.patched).toEqual([]); // the branch is already the right one
  });

  it("moves to the branch of the message when it is on another one", async () => {
    const state = backend();
    const { user, dialog } = await search("autre");
    await within(dialog).findByRole("option");
    await user.keyboard("{Enter}");
    const article = await screen.findByText("Autre réponse");
    await waitFor(() => expect(article.closest("[data-message-id]")).toHaveClass("outline-accent"));
    expect(state.patched).toEqual([{ current_leaf_id: 13 }]);
  });

  it("says when nothing is found, and when the search fails", async () => {
    backend();
    const { user, dialog } = await search("zzz");
    expect(await within(dialog).findByText("Aucune conversation ne correspond.")).toBeInTheDocument();
    server.use(http.post("*/api/search", () => HttpResponse.json({ detail: "Panne" }, { status: 500 })));
    await user.keyboard("y");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Panne");
  });
});

describe("pins", () => {
  it("a pinned conversation goes to the top of the list, and back", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderAppAt("/");
    const nav = await screen.findByRole("navigation", { name: "Conversations" });
    const titles = () => within(nav).getAllByRole("link").map((l) => l.textContent);
    await waitFor(() => expect(titles()).toEqual(["Tri en Python", "Recette"]));
    await user.click(within(nav).getByRole("button", { name: "Actions pour « Recette »" }));
    await user.click(await screen.findByRole("menuitem", { name: "Épingler" }));
    const pinned = await within(nav).findByRole("region", { name: "Épinglées" });
    expect(within(pinned).getByRole("link")).toHaveTextContent("Recette");
    expect(titles()).toEqual(["Recette", "Tri en Python"]);

    await user.click(within(nav).getByRole("button", { name: "Actions pour « Recette »" }));
    await user.click(await screen.findByRole("menuitem", { name: "Détacher" }));
    await waitFor(() => expect(titles()).toEqual(["Tri en Python", "Recette"]));
    expect(within(nav).queryByRole("region", { name: "Épinglées" })).not.toBeInTheDocument();
    expect(state.patched).toEqual([{ pinned: true }, { pinned: false }]);
  });
});
