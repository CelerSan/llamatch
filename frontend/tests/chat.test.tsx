import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import Composer from "../src/chat/Composer.tsx";
import { readingStats, splitModelName, writingStats } from "../src/chat/messageStats.ts";
import { renderAppAt, USER_MENU } from "./render.tsx";
import { ALICE, PERSONAL, server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";

function message(overrides: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: null,
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [],
    attachments: [],
    ...overrides,
  };
}

const CONVERSATIONS: Conversation[] = [
  {
    id: "7",
    title: "Recette des crêpes",
    created_at: NOW,
    updated_at: NOW,
    current_leaf_id: 4,
    last_provider_id: 3,
    last_model: "fake-slow",
    messages: [
      message({ id: 1, role: "user", content: "salut" }),
      message({
        id: 2,
        role: "assistant",
        content: "Écho : salut",
        parent_id: 1,
        model: "fake-echo",
        metadata: {
          prompt_tokens: 444,
          first_token_ms: 2600,
          completion_tokens: 60,
          duration_ms: 5500,
          tokens_per_second: 20.97,
        },
      }),
      message({ id: 3, role: "user", content: "raconte\nune histoire", parent_id: 2 }),
      message({
        id: 4,
        role: "assistant",
        content: "morceau 1 morceau 2",
        parent_id: 3,
        model: "fake-slow",
        status: "interrupted",
      }),
    ],
  },
  {
    id: "3",
    title: "Erreur de serveur",
    created_at: NOW,
    updated_at: NOW,
    current_leaf_id: 6,
    last_provider_id: 3,
    last_model: "fake-echo",
    messages: [
      message({ id: 5, role: "user", content: "#erreur500" }),
      message({
        id: 6,
        role: "assistant",
        content: "",
        parent_id: 5,
        status: "error",
        metadata: { error: "Le serveur du modèle a rencontré une erreur (code 500)." },
      }),
    ],
  },
];

function withConversations() {
  server.use(
    http.get("*/api/conversations", () =>
      HttpResponse.json(CONVERSATIONS.map(({ id, title, created_at, updated_at }) => ({ id, title, created_at, updated_at }))),
    ),
    http.get("*/api/conversations/:id", ({ params }) => {
      const found = CONVERSATIONS.find((c) => c.id === params.id);
      return found
        ? HttpResponse.json(found)
        : HttpResponse.json({ detail: "Conversation introuvable." }, { status: 404 });
    }),
  );
}

afterEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

describe("main layout", () => {
  it("shows the sidebar, the conversations (most recent first) and the input", async () => {
    withConversations();
    renderAppAt("/");
    const sidebar = await screen.findByRole("complementary", { name: "Barre latérale" });
    await waitFor(() =>
      expect(within(sidebar).getByRole("link", { name: "Nouvelle conversation" })).toHaveAttribute("href", `/w/${PERSONAL.id}`),
    );
    expect(within(sidebar).getByRole("button", { name: USER_MENU })).toBeInTheDocument();
    const list = within(sidebar).getByRole("navigation", { name: "Conversations" });
    await waitFor(() =>
      expect(within(list).getAllByRole("link").map((l) => l.textContent)).toEqual([
        "Recette des crêpes",
        "Erreur de serveur",
      ]),
    );
    expect(await screen.findByTestId("splash")).toHaveRole("heading");
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  });

  it("says when there is no conversation yet", async () => {
    renderAppAt("/");
    expect(await screen.findByText("Aucune conversation pour l'instant.")).toBeInTheDocument();
  });

  it("hides the admin entries of the account menu from simple users", async () => {
    server.use(http.get("*/api/auth/me", () => HttpResponse.json(ALICE)));
    renderAppAt("/");
    await screen.findByTestId("splash");
    await userEvent.setup().click(screen.getByRole("button", { name: USER_MENU }));
    expect(await screen.findByRole("menuitem", { name: "Paramètres" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Administration" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Design" })).not.toBeInTheDocument();
  });

  it("folds and unfolds the sidebar, and remembers it", async () => {
    const user = userEvent.setup();
    withConversations();
    const { unmount } = renderAppAt("/");
    await user.click(await screen.findByRole("button", { name: "Replier la barre latérale" }));
    expect(screen.queryByRole("navigation", { name: "Conversations" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nouvelle conversation" })).toBeInTheDocument();
    unmount();

    renderAppAt("/");
    await user.click(await screen.findByRole("button", { name: "Ouvrir la barre latérale" }));
    expect(await screen.findByRole("navigation", { name: "Conversations" })).toBeInTheDocument();
  });
});

describe("opening a conversation", () => {
  it("clicking a conversation changes the address and shows its messages", async () => {
    const user = userEvent.setup();
    withConversations();
    renderAppAt("/");
    await user.click(await screen.findByRole("link", { name: "Recette des crêpes" }));

    expect(screen.getByTestId("location")).toHaveTextContent("/c/7");
    expect(await screen.findByRole("heading", { level: 1, name: "Recette des crêpes" })).toBeInTheDocument();
    expect(screen.getByText("salut")).toHaveAttribute("data-role", "user");
    const answers = screen.getAllByRole("article", { name: "Réponse de l'assistant" });
    expect(answers).toHaveLength(2);
    expect(within(answers[0]).getByText("Écho : salut")).toBeInTheDocument();
    expect(within(answers[1]).getByText("Réponse interrompue")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Recette des crêpes" })).toHaveAttribute("aria-current", "page");

    await user.click(screen.getByRole("link", { name: "Erreur de serveur" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/c/3");
    expect(
      await screen.findByText("La réponse a échoué : Le serveur du modèle a rencontré une erreur (code 500)."),
    ).toBeInTheDocument();
    expect(screen.queryByText("salut")).not.toBeInTheDocument();
  });

  it("keeps the line breaks of user messages", async () => {
    withConversations();
    renderAppAt("/c/7");
    const bubble = await screen.findByText(/raconte/);
    expect(bubble.textContent).toBe("raconte\nune histoire");
    expect(bubble.className).toContain("whitespace-pre-wrap");
  });

  it("an unknown conversation says so", async () => {
    withConversations();
    renderAppAt("/c/999");
    expect(await screen.findByRole("heading", { name: "Conversation introuvable" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Commencer une nouvelle conversation" })).toHaveAttribute("href", `/w/${PERSONAL.id}`);
  });

  it("'Nouvelle conversation' goes back to the welcome screen", async () => {
    const user = userEvent.setup();
    withConversations();
    renderAppAt("/c/7");
    await screen.findByRole("heading", { level: 1, name: "Recette des crêpes" });
    await user.click(screen.getByRole("link", { name: "Nouvelle conversation" }));
    expect(screen.getByTestId("location")).toHaveTextContent(`/w/${PERSONAL.id}`);
    expect(await screen.findByTestId("splash")).toBeInTheDocument();
  });

});

describe("message details (like the reference design)", () => {
  it("the model and the figures are in the … menu of the answer, no longer under the messages", async () => {
    const user = userEvent.setup();
    withConversations();
    renderAppAt("/c/7");
    const answer = (await screen.findAllByRole("article", { name: "Réponse de l'assistant" }))[0];
    expect(screen.queryByText("444 tokens")).not.toBeInTheDocument();
    await user.click(within(answer).getByRole("button", { name: "Plus d'actions" }));
    const menu = await screen.findByRole("menu");
    const details = within(within(menu).getByRole("group"));
    for (const text of [
      "fake-echo",
      "Faux LLM",
      "444 tokens",
      "2,6 s",
      "170,77 tokens/s",
      "60 tokens",
      "2,9 s", // 5.5 s in all, minus 2.6 s of reading
      "20,97 t/s",
    ])
      expect(details.getByText(text)).toBeInTheDocument();
    expect(menu).toHaveAccessibleDescription(/Détails.*fake-echo/);
  });

  it("the actions of the last answer are always shown, those of the others when pointed at", async () => {
    withConversations();
    renderAppAt("/c/7");
    const answers = await screen.findAllByRole("article", { name: "Réponse de l'assistant" });
    const bar = (element: Element) =>
      within(element as HTMLElement).getByRole("button", { name: "Copier" }).parentElement;
    expect(bar(answers.at(-1)!)).not.toHaveClass("opacity-0");
    const hidden = [screen.getByText("salut").closest("[data-role=user-message]")!, ...answers.slice(0, -1)];
    for (const message of hidden)
      // Shown for the keyboard and on a phone too.
      expect(bar(message)).toHaveClass(
        "opacity-0",
        "group-hover/message:opacity-100",
        "group-focus-within/message:opacity-100",
        "max-md:opacity-100",
      );
  });

  it("copy, regenerate and duplicate work; no edit or delete button any more", async () => {
    const user = userEvent.setup();
    withConversations();
    renderAppAt("/c/7");
    const answer = (await screen.findAllByRole("article", { name: "Réponse de l'assistant" }))[0];
    const a = within(answer);
    for (const label of [/Modifier/, /Supprimer/]) {
      expect(a.queryByRole("button", { name: label })).not.toBeInTheDocument();
    }
    expect(a.getByRole("button", { name: "Régénérer" })).toBeEnabled(); // step 23
    await user.click(a.getByRole("button", { name: "Plus d'actions" }));
    expect(await screen.findByRole("menuitem", { name: "Dupliquer à partir d'ici" })).toBeEnabled(); // step 25
    await user.keyboard("{Escape}");
    await user.click(a.getByRole("button", { name: "Copier" }));
    expect(await navigator.clipboard.readText()).toBe("Écho : salut");
    expect(await screen.findByText("Copié dans le presse-papiers")).toBeInTheDocument();

    const question = screen.getByText("salut").closest("[data-role=user-message]") as HTMLElement;
    const q = within(question);
    expect(q.queryByRole("button", { name: /Régénérer|Réessayer|Supprimer|Plus d'actions/ })).not.toBeInTheDocument();
    expect(q.getByRole("button", { name: "Copier" })).toBeEnabled();
    expect(q.getByRole("button", { name: "Modifier" })).toBeEnabled();
  });

  it("shows the reasoning in a foldable block", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("*/api/conversations/:id", () =>
        HttpResponse.json({
          ...CONVERSATIONS[0],
          messages: [
            message({ id: 1, role: "user", content: "TEST" }),
            message({
              id: 2,
              role: "assistant",
              parent_id: 1,
              content: "Bonjour ! Comment puis-je aider ?",
              reasoning: "L'utilisateur a envoyé TEST.",
              model: "Qwen3.6-35B-A3B",
            }),
          ],
        }),
      ),
    );
    renderAppAt("/c/7");
    // A saved answer: the reasoning is folded away (step 22), and opens on click.
    const toggle = await screen.findByRole("button", { name: "Réflexion" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("L'utilisateur a envoyé TEST.")).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByText("L'utilisateur a envoyé TEST.")).toBeVisible();
  });

  it("splits model names and formats figures in French", () => {
    expect(splitModelName("Qwen3.6-35B-A3B")).toEqual({ name: "Qwen3.6", size: "35B-A3B" });
    expect(splitModelName("llama-3.1-8b-instruct")).toEqual({ name: "llama-3.1", size: "8B" });
    expect(splitModelName("fake-echo")).toEqual({ name: "fake-echo", size: null });
    expect(splitModelName("gpt-4o")).toEqual({ name: "gpt-4o", size: null });
    expect(readingStats(undefined)).toEqual([]);
    const answer = CONVERSATIONS[1].messages[1];
    expect(writingStats(answer)).toEqual([]); // a failed answer has no figures
  });
});

describe("Composer", () => {
  it("Enter sends, Shift + Enter adds a line", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Composer onSend={onSend} />);
    const field = screen.getByRole("textbox", { name: "Message" });
    await user.type(field, "ligne 1{Shift>}{Enter}{/Shift}ligne 2");
    expect(field).toHaveValue("ligne 1\nligne 2");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("ligne 1\nligne 2", []); // no image (step 29)
    expect(field).toHaveValue(""); // sent: the field is emptied
  });

  it("does not send an empty message; the button follows the text", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Composer onSend={onSend} />);
    const button = screen.getByRole("button", { name: "Envoyer" });
    expect(button).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "   {Enter}");
    expect(onSend).not.toHaveBeenCalled();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "ok");
    expect(button).toBeEnabled();
    await user.click(button);
    expect(onSend).toHaveBeenCalledWith("   ok", []);
  });

  it("Enter while typing an accented character does not send", () => {
    const onSend = vi.fn();
    render(<Composer onSend={onSend} />);
    const field = screen.getByRole("textbox", { name: "Message" });
    field.focus();
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true });
    field.dispatchEvent(event);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps the text when the sender refuses it", async () => {
    const user = userEvent.setup();
    render(<Composer onSend={() => false} />);
    const field = screen.getByRole("textbox", { name: "Message" });
    await user.type(field, "garde-moi{Enter}");
    expect(field).toHaveValue("garde-moi");
  });

  it("grows with its text, up to a maximum height", async () => {
    const user = userEvent.setup();
    let contentHeight = 24;
    const spy = vi
      .spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get")
      .mockImplementation(() => contentHeight);
    render(<Composer onSend={vi.fn()} />);
    const field = screen.getByRole("textbox", { name: "Message" });
    contentHeight = 96;
    await user.type(field, "1{Shift>}{Enter}{/Shift}2{Shift>}{Enter}{/Shift}3");
    expect(field.style.height).toBe("96px");
    contentHeight = 2000;
    await user.type(field, "{Shift>}{Enter}{/Shift}4");
    expect(field.style.height).toBe("320px");
    spy.mockRestore();
  });

  it("can be disabled", () => {
    render(<Composer onSend={vi.fn()} disabled />);
    expect(screen.getByRole("textbox", { name: "Message" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeDisabled();
  });
});

describe("accessibility of the chat screens (axe-core)", () => {
  async function violations() {
    const { default: axe } = await import("axe-core");
    const results = await axe.run(
      { exclude: [['[data-testid="location"]']] },
      { resultTypes: ["violations"] },
    );
    return results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`);
  }

  it.each(["light", "dark"])("welcome screen and conversation, %s theme", async (theme) => {
    document.documentElement.lang = "fr";
    document.title = "Llamatch";
    document.documentElement.dataset.theme = theme;
    withConversations();
    const { unmount } = renderAppAt("/");
    await screen.findByTestId("splash");
    await screen.findByRole("link", { name: "Recette des crêpes" });
    expect(await violations()).toEqual([]);
    unmount();

    renderAppAt("/c/7");
    await screen.findByText("Écho : salut");
    expect(await violations()).toEqual([]);
    delete document.documentElement.dataset.theme;
  });
});
