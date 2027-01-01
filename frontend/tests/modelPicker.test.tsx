import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";

afterEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

function message(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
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
    sibling_ids: [],
    attachments: [],
    ...fields,
  };
}

function conversation(id: number, fields: Partial<Conversation> = {}) {
  server.use(
    http.get(`*/api/conversations/${id}`, () =>
      HttpResponse.json({
        id: String(id),
        title: `Conversation ${id}`,
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: null,
        last_model: null,
        messages: [],
        ...fields,
      } satisfies Conversation),
    ),
  );
}

async function openPicker(user: ReturnType<typeof userEvent.setup>, name: RegExp | string = /^Modèle : /) {
  await user.click(await screen.findByRole("button", { name }));
  return screen.findByRole("listbox", { name: "Modèles" });
}

describe("model picker", () => {
  it("lists the models grouped by provider", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    const list = await openPicker(user);
    const groups = within(list).getAllByRole("group");
    expect(groups.map((g) => within(g).getAllByRole("option").map((o) => o.textContent))).toEqual([
      ["fake-echo", "fake-slow"],
      ["Qwen3.6-35B-A3B"],
    ]);
    expect(within(list).getByRole("group", { name: "Faux LLM" })).toBeInTheDocument();
    expect(within(list).getByRole("group", { name: "Qwen 35B" })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: "fake-echo" })).toHaveAttribute("aria-selected", "true");
  });

  it("search filters by model or provider, ignoring case and accents", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    const list = await openPicker(user);
    await user.keyboard("SLOW");
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["fake-slow"]);
    await user.clear(screen.getByRole("combobox", { name: "Rechercher un modèle" }));
    await user.keyboard("faux echo");
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["fake-echo"]);
    await user.keyboard("zzz");
    expect(within(list).getByText("Aucun modèle ne correspond.")).toBeInTheDocument();
  });

  it("works with the keyboard: Enter opens, arrows move, Enter chooses, Escape closes", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    const trigger = await screen.findByRole("button", { name: /^Modèle : fake-echo/ });
    trigger.focus();
    await user.keyboard("{Enter}");
    const search = await screen.findByRole("combobox", { name: "Rechercher un modèle" });
    expect(search).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(search.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: "Qwen3.6-35B-A3B" }).id,
    );
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Modèle : Qwen3.6-35B-A3B (Qwen 35B)" })).toBeInTheDocument();

    await openPicker(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /^Modèle : Qwen3.6/ })).toHaveFocus();
  });

  it("has no accessibility error while open (axe-core)", async () => {
    const user = userEvent.setup();
    document.documentElement.lang = "fr";
    document.title = "Llamatch";
    renderAppAt("/");
    await openPicker(user);
    const results = await axe.run(
      { exclude: [['[data-testid="location"]']] },
      { resultTypes: ["violations"], rules: { region: { enabled: false } } },
    );
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("which model is selected", () => {
  it("a new conversation uses the administrator's default model", async () => {
    server.use(
      http.get("*/api/models/default", () => HttpResponse.json({ provider_id: 2, model_id: "Qwen3.6-35B-A3B" })),
    );
    renderAppAt("/");
    expect(await screen.findByRole("button", { name: "Modèle : Qwen3.6-35B-A3B (Qwen 35B)" })).toBeInTheDocument();
  });

  it("the last model chosen on this device beats the default one", async () => {
    window.localStorage.setItem("llamatch.last-model", "3::fake-slow");
    server.use(
      http.get("*/api/models/default", () => HttpResponse.json({ provider_id: 2, model_id: "Qwen3.6-35B-A3B" })),
    );
    renderAppAt("/");
    expect(await screen.findByRole("button", { name: "Modèle : fake-slow (Faux LLM)" })).toBeInTheDocument();
  });

  it("a conversation reopens with the model of its last message", async () => {
    window.localStorage.setItem("llamatch.last-model", "3::fake-echo");
    conversation(8, { last_provider_id: 2, last_model: "Qwen3.6-35B-A3B" });
    renderAppAt("/c/8");
    expect(await screen.findByRole("button", { name: "Modèle : Qwen3.6-35B-A3B (Qwen 35B)" })).toBeInTheDocument();
  });

  it("a model chosen in one conversation is not carried over to another", async () => {
    const user = userEvent.setup();
    conversation(8, { last_provider_id: 3, last_model: "fake-echo" });
    conversation(9, { last_provider_id: 3, last_model: "fake-slow" });
    server.use(
      http.get("*/api/conversations", () =>
        HttpResponse.json([
          { id: 8, title: "Conversation 8", created_at: NOW, updated_at: NOW },
          { id: 9, title: "Conversation 9", created_at: NOW, updated_at: NOW },
        ]),
      ),
    );
    renderAppAt("/c/8");
    await openPicker(user, /^Modèle : fake-echo/);
    await user.keyboard("qwen{Enter}");
    await user.click(screen.getByRole("link", { name: "Conversation 9" }));
    expect(await screen.findByRole("button", { name: "Modèle : fake-slow (Faux LLM)" })).toBeInTheDocument();
  });

  it("a model that is no longer available is clearly reported and blocks sending", async () => {
    const user = userEvent.setup();
    conversation(8, { last_provider_id: 9, last_model: "ancien-modele" });
    renderAppAt("/c/8");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Le modèle « ancien-modele » n'est plus disponible. Choisis-en un autre pour continuer cette conversation.",
    );
    expect(screen.getByRole("textbox", { name: "Message" })).toBeDisabled();

    await openPicker(user, "Modèle indisponible : ancien-modele");
    await user.click(screen.getByRole("option", { name: "fake-echo" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeEnabled();
  });
});

describe("model of each answer", () => {
  it("is in the details of its menu, with its provider", async () => {
    conversation(8, {
      messages: [
        message({ id: 1, role: "user", content: "Un haïku sur le café" }),
        message({ id: 2, role: "assistant", content: "Arôme du matin…", parent_id: 1, provider_id: 2, provider_name: "Qwen 35B", model: "Qwen3.6-35B-A3B" }),
        message({ id: 3, role: "user", content: "#historique", parent_id: 2 }),
        message({ id: 4, role: "assistant", content: "Messages reçus : 3.", parent_id: 3, provider_id: 3, provider_name: "Faux LLM", model: "fake-echo" }),
        message({ id: 5, role: "user", content: "encore", parent_id: 4 }),
        message({ id: 6, role: "assistant", content: "ok", parent_id: 5, provider_id: null, provider_name: null, model: "vieux-modele" }),
      ],
    });
    renderAppAt("/c/8");
    const answers = await screen.findAllByRole("article", { name: "Réponse de l'assistant" });
    const user = userEvent.setup();
    const expected = [
      ["Qwen3.6-35B-A3B", "Qwen 35B"],
      ["fake-echo", "Faux LLM"],
      ["vieux-modele", "fournisseur supprimé"],
    ];
    for (const [index, texts] of expected.entries()) {
      await user.click(within(answers[index]).getByRole("button", { name: "Plus d'actions" }));
      const menu = await screen.findByRole("menu");
      for (const text of texts) expect(within(menu).getByText(text)).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    }
  });
});

describe("administration: default model", () => {
  it("an administrator chooses the default model of new conversations (model library)", async () => {
    let saved: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/admin/model-settings", () => HttpResponse.json([])),
      http.put("*/api/admin/default-model", async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(saved);
      }),
    );
    const user = userEvent.setup();
    renderAppAt("/admin/models?model=2%3A%3AQwen3.6-35B-A3B");
    const sheet = await screen.findByRole("complementary", { name: "Fiche de Qwen3.6-35B-A3B" });
    const role = within(sheet).getByRole("button", { name: "Nouvelles conversations" });
    expect(role).toHaveAttribute("aria-pressed", "false");
    await user.click(role);
    await waitFor(() => expect(saved).toEqual({ provider_id: 2, model_id: "Qwen3.6-35B-A3B" }));
  });

  it("the title model is the conversation's own unless chosen (model library)", async () => {
    let saved: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/admin/model-settings", () => HttpResponse.json([])),
      http.put("*/api/admin/models/title-model", async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(saved);
      }),
    );
    const user = userEvent.setup();
    renderAppAt("/admin/models?model=3%3A%3Afake-echo");
    const sheet = await screen.findByRole("complementary", { name: "Fiche de fake-echo" });
    expect(within(sheet).getByText(/chaque titre est écrit par le modèle de sa\s+conversation/)).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Titres des conversations" }));
    await waitFor(() => expect(saved).toEqual({ provider_id: 3, model_id: "fake-echo" }));
  });
});
