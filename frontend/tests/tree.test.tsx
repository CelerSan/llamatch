import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, ConversationTree, Message, TreeNode } from "../src/api/conversations.ts";
import { HEADER_MENU, renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-11-20T10:00:00Z";

function msg(id: number, role: "user" | "assistant", content: string, parent: number | null): Message {
  return {
    id,
    role,
    content,
    parent_id: parent,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: role === "assistant" ? "fake-echo" : null,
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_ids: [id],
    attachments: [],
    sibling_count: 1,
    sibling_position: 1,
  };
}

function node(id: number, role: "user" | "assistant", excerpt: string, children: TreeNode[] = []): TreeNode {
  return { id, role, excerpt, model: role === "assistant" ? "fake-echo" : null, status: "complete", children };
}

// un → Écho : un → { deux → Écho : deux → trois → Écho : trois | DEUX → Écho : DEUX }
const TREE: ConversationTree = {
  current_leaf_id: 8,
  roots: [
    node(1, "user", "un", [
      node(2, "assistant", "Écho : un", [
        node(3, "user", "deux", [
          node(4, "assistant", "Écho : deux", [
            node(5, "user", "trois", [node(6, "assistant", "Écho : trois")]),
          ]),
        ]),
        node(7, "user", "DEUX", [node(8, "assistant", "Écho : DEUX")]),
      ]),
    ]),
  ],
};
const EDITED_PATH = [
  msg(1, "user", "un", null),
  msg(2, "assistant", "Écho : un", 1),
  msg(7, "user", "DEUX", 2),
  msg(8, "assistant", "Écho : DEUX", 7),
];
const OLD_PATH = [
  msg(1, "user", "un", null),
  msg(2, "assistant", "Écho : un", 1),
  msg(3, "user", "deux", 2),
  msg(4, "assistant", "Écho : deux", 3),
  msg(5, "user", "trois", 4),
  msg(6, "assistant", "Écho : trois", 5),
];

function conversation(id: number, messages: Message[], title = "Compter"): Conversation {
  return {
    id: String(id),
    title,
    created_at: NOW,
    updated_at: NOW,
    current_leaf_id: messages.at(-1)?.id ?? null,
    last_provider_id: 3,
    last_model: "fake-echo",
    messages,
  };
}

function backend() {
  const state = { path: EDITED_PATH, patched: [] as unknown[], duplicated: [] as unknown[] };
  server.use(
    http.get("*/api/conversations/7", () => HttpResponse.json(conversation(7, state.path))),
    http.get("*/api/conversations/7/tree", () => HttpResponse.json(TREE)),
    http.patch("*/api/conversations/7", async ({ request }) => {
      const body = (await request.json()) as { current_leaf_id: number };
      state.patched.push(body);
      state.path = body.current_leaf_id <= 6 ? OLD_PATH : EDITED_PATH;
      return HttpResponse.json(conversation(7, state.path));
    }),
    http.post("*/api/conversations/7/duplicate", async ({ request }) => {
      state.duplicated.push(await request.json());
      return HttpResponse.json(conversation(42, OLD_PATH.slice(0, 3), "Compter (copie)"), {
        status: 201,
      });
    }),
    http.get("*/api/conversations/42", () =>
      HttpResponse.json(conversation(42, OLD_PATH.slice(0, 3), "Compter (copie)")),
    ),
  );
  return state;
}

async function openTree(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: HEADER_MENU }));
  await user.click(await screen.findByRole("menuitem", { name: "Voir l'arbre" }));
  const panel = await screen.findByRole("complementary", { name: "Arbre de la conversation" });
  await within(panel).findByRole("button", { name: "Question : un" });
  return panel;
}

describe("conversation tree", () => {
  it("shows every branch, the one shown highlighted", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/c/7");
    const panel = await openTree(user);
    await user.click(screen.getByRole("button", { name: HEADER_MENU }));
    expect(await screen.findByRole("menuitem", { name: "Masquer l'arbre" })).toBeInTheDocument();
    await user.keyboard("{Escape}");

    // The fork at "deux" / "DEUX".
    const branches = within(panel).getByRole("list", { name: "Branches" });
    expect(within(branches).getAllByRole("button", { name: /^Question : / }).map((b) => b.textContent)).toEqual([
      "deux",
      "trois",
      "DEUX",
    ]);
    // Highlighted: un, Écho : un, DEUX, Écho : DEUX.
    const current = within(panel)
      .getAllByRole("button", { current: true })
      .map((b) => b.textContent);
    expect(current).toEqual(["un", "Écho : un", "DEUX", "Écho : DEUX"]);
    expect(within(panel).getByRole("button", { name: "Réponse (fake-echo) : Écho : trois" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("clicking a node shows its branch", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    const panel = await openTree(user);
    await user.click(within(panel).getByRole("button", { name: "Question : trois" }));
    expect(state.patched).toEqual([{ current_leaf_id: 5 }]);
    expect(await screen.findByText("Écho : trois", { selector: "p" })).toBeInTheDocument();
    await waitFor(() =>
      expect(within(panel).getByRole("button", { name: "Question : trois" })).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );
    expect(within(panel).getByRole("button", { name: "Question : DEUX" })).not.toHaveAttribute("aria-current");
  });

  it("duplicates from a node into a new conversation, then opens it", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    const panel = await openTree(user);
    const row = within(panel).getByRole("button", { name: "Question : deux" }).parentElement as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Dupliquer à partir d'ici" }));
    expect(state.duplicated).toEqual([{ message_id: 3 }]);
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/c/42"));
    expect(await screen.findByRole("heading", { level: 1, name: "Compter (copie)" })).toBeInTheDocument();
    expect(await screen.findByText("Copie créée")).toBeInTheDocument();
  });

  it("duplicating also works from the menu of an answer", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    const answer = (await screen.findByText("Écho : DEUX")).closest("article") as HTMLElement;
    await user.click(within(answer).getByRole("button", { name: "Plus d'actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Dupliquer à partir d'ici" }));
    expect(state.duplicated).toEqual([{ message_id: 8 }]);
  });

  it("the panel closes, and has no accessibility error (axe-core)", async () => {
    const user = userEvent.setup();
    backend();
    document.documentElement.lang = "fr";
    document.title = "Llamatch";
    renderAppAt("/c/7");
    const panel = await openTree(user);
    const results = await axe.run(
      { exclude: [['[data-testid="location"]']] },
      { resultTypes: ["violations"] },
    );
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await user.click(within(panel).getByRole("button", { name: "Fermer l'arbre" }));
    expect(screen.queryByRole("complementary", { name: "Arbre de la conversation" })).not.toBeInTheDocument();
  });
});
