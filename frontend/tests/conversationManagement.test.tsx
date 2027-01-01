import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, ConversationSummary } from "../src/api/conversations.ts";
import { groupByDate } from "../src/layout/dateGroups.ts";
import { renderAppAt } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

function at(daysAgo: number, hour = 9): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
}

function summary(id: number, title: string, daysAgo: number): ConversationSummary {
  const when = at(daysAgo);
  return { id: String(id), title, created_at: when, updated_at: when };
}

function backend(list: ConversationSummary[]) {
  const state = { list, patched: [] as unknown[], deleted: [] as number[] };
  server.use(
    http.get("*/api/conversations", () => HttpResponse.json(state.list)),
    http.get("*/api/conversations/:id", ({ params }) => {
      const found = state.list.find((c) => c.id === params.id);
      if (!found) return HttpResponse.json({ detail: "Conversation introuvable." }, { status: 404 });
      return HttpResponse.json({
        ...found,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: [],
      } satisfies Conversation);
    }),
    http.patch("*/api/conversations/:id", async ({ params, request }) => {
      const body = (await request.json()) as { title: string };
      state.patched.push({ id: Number(params.id), ...body });
      state.list = state.list.map((c) => (c.id === params.id ? { ...c, title: body.title } : c));
      const saved = state.list.find((c) => c.id === params.id)!;
      return HttpResponse.json({ ...saved, current_leaf_id: null, last_provider_id: null, last_model: null, messages: [] });
    }),
    http.delete("*/api/conversations/:id", ({ params }) => {
      state.deleted.push(Number(params.id));
      state.list = state.list.filter((c) => c.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return state;
}

const LIST = [
  summary(1, "Tri en Python", 0),
  summary(2, "Recette de crêpes", 1),
  summary(3, "Voyage au Japon", 4),
  summary(4, "Vieux sujet", 30),
];

describe("grouping by date", () => {
  it("Aujourd'hui, Hier, 7 derniers jours, Plus ancien (empty groups left out)", () => {
    const now = new Date();
    expect(groupByDate(LIST, now).map((g) => [g.label, g.conversations.map((c) => c.id)])).toEqual([
      ["Aujourd'hui", ["1"]],
      ["Hier", ["2"]],
      ["7 derniers jours", ["3"]],
      ["Plus ancien", ["4"]],
    ]);
    expect(groupByDate([summary(5, "a", 0), summary(6, "b", 0)], now).map((g) => g.label)).toEqual([
      "Aujourd'hui",
    ]);
    // Late yesterday is still "Hier", early today is "Aujourd'hui".
    const lateYesterday = { ...summary(7, "x", 1), updated_at: at(1, 23) };
    const earlyToday = { ...summary(8, "y", 0), updated_at: at(0, 0) };
    expect(groupByDate([earlyToday, lateYesterday], now).map((g) => g.label)).toEqual(["Aujourd'hui", "Hier"]);
  });

  it("the sidebar shows the groups", async () => {
    backend(LIST);
    renderAppAt("/");
    const nav = await screen.findByRole("navigation", { name: "Conversations" });
    await within(nav).findByText("Tri en Python");
    expect(within(nav).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Aujourd'hui",
      "Hier",
      "7 derniers jours",
      "Plus ancien",
    ]);
    expect(within(within(nav).getByRole("region", { name: "Hier" })).getByRole("link")).toHaveTextContent(
      "Recette de crêpes",
    );
  });
});

describe("renaming", () => {
  it("from the … menu: Enter saves", async () => {
    const user = userEvent.setup();
    const state = backend(LIST);
    renderAppAt("/c/1");
    await user.click(await screen.findByRole("button", { name: "Actions pour « Tri en Python »" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renommer" }));
    const field = await screen.findByRole("textbox", { name: "Nouveau titre" });
    expect(field).toHaveValue("Tri en Python");
    await user.clear(field);
    await user.type(field, "Tri Python{Enter}");
    await waitFor(() => expect(state.patched).toEqual([{ id: 1, title: "Tri Python" }]));
    const nav = screen.getByRole("navigation", { name: "Conversations" });
    expect(await within(nav).findByRole("link", { name: "Tri Python" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 1, name: "Tri Python" })).toBeInTheDocument();
  });

  it("double-click renames in place; Escape cancels", async () => {
    const user = userEvent.setup();
    const state = backend(LIST);
    renderAppAt("/");
    await user.dblClick(await screen.findByRole("link", { name: "Recette de crêpes" }));
    const field = screen.getByRole("textbox", { name: "Nouveau titre" });
    await user.type(field, " bretonnes{Escape}");
    expect(screen.queryByRole("textbox", { name: "Nouveau titre" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Recette de crêpes" })).toBeInTheDocument();
    expect(state.patched).toEqual([]);
  });
});

describe("deleting", () => {
  it("asks for confirmation; Cancel keeps it, Delete removes it", async () => {
    const user = userEvent.setup();
    const state = backend(LIST);
    renderAppAt("/");
    await user.click(await screen.findByRole("button", { name: "Actions pour « Voyage au Japon »" }));
    await user.click(await screen.findByRole("menuitem", { name: "Supprimer" }));
    const dialog = await screen.findByRole("dialog", { name: "Supprimer cette conversation ?" });
    expect(dialog).toHaveTextContent("« Voyage au Japon » et tous ses messages seront supprimés définitivement.");
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(state.deleted).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Actions pour « Voyage au Japon »" }));
    await user.click(await screen.findByRole("menuitem", { name: "Supprimer" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(state.deleted).toEqual([3]));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Voyage au Japon" })).not.toBeInTheDocument());
    expect(await screen.findByText("Conversation supprimée")).toBeInTheDocument();
  });

  it("deleting the open conversation goes back to the welcome screen", async () => {
    const user = userEvent.setup();
    backend(LIST);
    renderAppAt("/c/2");
    await screen.findByRole("heading", { level: 1, name: "Recette de crêpes" });
    await user.click(screen.getByRole("button", { name: "Actions pour « Recette de crêpes »" }));
    await user.click(await screen.findByRole("menuitem", { name: "Supprimer" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(new RegExp(`^/w/${PERSONAL.id}$`)));
  });
});

describe("automatic title", () => {
  it("the title written by the model appears at once in the sidebar and the page", async () => {
    const user = userEvent.setup();
    backend([summary(1, "Comment trier une liste", 0)]);
    const encoder = new TextEncoder();
    const sse = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post("*/api/conversations/1/messages", () => {
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            for (const part of [
              sse("user_message", { id: 1, parent_id: null }),
              sse("assistant_start", { id: 2, parent_id: 1, provider_id: 3, model: "fake-echo" }),
              sse("content_delta", { text: "Utilise sorted()." }),
              sse("assistant_end", { id: 2, status: "complete", metadata: {} }),
              sse("conversation_title", { id: "1", title: "Tri de listes Python" }),
            ])
              controller.enqueue(encoder.encode(part));
            await held; // the stream stays open: nothing is reloaded yet
            controller.close();
          },
        });
        return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    renderAppAt("/c/1");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Comment trier une liste en Python ?{Enter}");
    const nav = screen.getByRole("navigation", { name: "Conversations" });
    expect(await within(nav).findByRole("link", { name: "Tri de listes Python" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Tri de listes Python" })).toBeInTheDocument();
    release();
  });
});
