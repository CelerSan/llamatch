import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationSummary } from "../src/api/conversations.ts";
import Badge from "../src/components/ui/Badge.tsx";
import Button from "../src/components/ui/Button.tsx";
import { MOBILE } from "../src/layout/useMediaQuery.ts";
import { applyTheme, loadRememberedTheme } from "../src/theme/theme.ts";
import { renderAppAt } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const NOW = new Date().toISOString();

afterEach(() => {
  applyTheme("system");
  vi.restoreAllMocks();
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

function conversations(list: ConversationSummary[]) {
  server.use(
    http.get("*/api/conversations", () => HttpResponse.json(list)),
    http.get("*/api/conversations/:id", ({ params }) => {
      const found = list.find((c) => c.id === params.id);
      return HttpResponse.json({
        ...found,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: [],
      });
    }),
  );
}

const LIST: ConversationSummary[] = [
  { id: "1", title: "Tri en Python", created_at: NOW, updated_at: NOW },
  { id: "2", title: "Recette de crêpes", created_at: NOW, updated_at: NOW },
  { id: "3", title: "Pyramides d'Égypte", created_at: NOW, updated_at: NOW },
];

describe("theme", () => {
  it("chosen in Mon compte: applied, saved with the account and in this browser", async () => {
    const user = userEvent.setup();
    let saved: Record<string, unknown> | null = null;
    server.use(
      http.put("*/api/preferences", async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(saved);
      }),
    );
    renderAppAt("/account");
    const group = await screen.findByRole("radiogroup", { name: "Apparence" });
    expect(within(group).getByRole("radio", { name: "Système" })).toBeChecked();

    await user.click(within(group).getByRole("radio", { name: "Sombre" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(loadRememberedTheme()).toBe("dark"); // applied again when the page opens
    await waitFor(() => expect(saved).toEqual({ theme: "dark" }));

    await user.click(within(group).getByRole("radio", { name: "Système" }));
    expect(document.documentElement).not.toHaveAttribute("data-theme");
    await waitFor(() => expect(saved).toEqual({ theme: "system" }));
  });

  it("the theme saved with the account is applied after login (another device)", async () => {
    server.use(http.get("*/api/preferences", () => HttpResponse.json({ theme: "dark" })));
    renderAppAt("/");
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "dark"));
    expect(loadRememberedTheme()).toBe("dark");
  });

  it("if saving fails, the previous theme comes back", async () => {
    const user = userEvent.setup();
    server.use(
      http.put("*/api/preferences", () => HttpResponse.json({ detail: "Erreur" }, { status: 500 })),
    );
    renderAppAt("/account");
    const group = await screen.findByRole("radiogroup", { name: "Apparence" });
    await user.click(within(group).getByRole("radio", { name: "Clair" }));
    expect(await screen.findByText("Le thème n'a pas été enregistré")).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: "Système" })).toBeChecked();
    expect(document.documentElement).not.toHaveAttribute("data-theme");
  });
});

describe("keyboard shortcuts", () => {
  it("Ctrl + Shift + O starts a new conversation", async () => {
    const user = userEvent.setup();
    conversations(LIST);
    renderAppAt("/c/2");
    await screen.findByRole("heading", { level: 1, name: "Recette de crêpes" });
    await user.keyboard("{Control>}{Shift>}O{/Shift}{/Control}");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(new RegExp(`^/w/${PERSONAL.id}$`)));
  });

  it("Ctrl + K searches conversations by title (accents ignored), Enter opens", async () => {
    const user = userEvent.setup();
    conversations(LIST);
    renderAppAt("/");
    await screen.findByRole("link", { name: "Tri en Python" });
    await user.keyboard("{Control>}k{/Control}");
    const dialog = await screen.findByRole("dialog", { name: "Rechercher une conversation" });
    const field = within(dialog).getByRole("combobox", { name: "Mots à chercher" });
    expect(field).toHaveFocus();
    await user.keyboard("py");
    expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Tri en Python",
      "Pyramides d'Égypte",
    ]);
    await user.clear(field);
    await user.keyboard("egypte");
    expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual(["Pyramides d'Égypte"]);
    await user.clear(field);
    await user.keyboard("py{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/c/3"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Ctrl + / shows the shortcuts", async () => {
    const user = userEvent.setup();
    renderAppAt("/");
    await screen.findByTestId("splash");
    await user.keyboard("{Control>}/{/Control}");
    const help = await screen.findByRole("dialog", { name: "Raccourcis clavier" });
    for (const label of [
      "Nouvelle conversation",
      "Rechercher une conversation",
      "Arrêter la réponse en cours",
      "Afficher cette aide",
    ]) {
      expect(within(help).getByText(label)).toBeInTheDocument();
    }
  });

  it("Escape stops the answer being written, but not when it only closes a dialog", async () => {
    const user = userEvent.setup();
    conversations([{ id: "7", title: "Essai", created_at: NOW, updated_at: NOW }]);
    let cancelled = false;
    server.use(
      http.post("*/api/conversations/7/messages", () => {
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('event: user_message\ndata: {"id": 1, "parent_id": null}\n\n'));
            controller.enqueue(
              encoder.encode('event: assistant_start\ndata: {"id": 2, "parent_id": 1, "provider_id": 3, "model": "fake-slow"}\n\n'),
            );
            controller.enqueue(encoder.encode('event: content_delta\ndata: {"text": "morceau 1 "}\n\n'));
          },
          cancel() {
            cancelled = true;
          },
        });
        return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "raconte{Enter}");
    await screen.findByText("morceau 1");

    // Escape closes the help dialog only.
    await user.keyboard("{Control>}/{/Control}");
    await screen.findByRole("dialog", { name: "Raccourcis clavier" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Arrêter la réponse" })).toBeInTheDocument();
    expect(cancelled).toBe(false);

    // Now Escape stops the answer.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(cancelled).toBe(true));
    expect(await screen.findByText("Réponse interrompue")).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  function phone() {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: query === MOBILE,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
  }

  it("the sidebar becomes a drawer opened from a menu button", async () => {
    const user = userEvent.setup();
    phone();
    conversations(LIST);
    renderAppAt("/");
    const menu = await screen.findByRole("button", { name: "Ouvrir le menu" });
    expect(screen.queryByRole("complementary", { name: "Barre latérale" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Tri en Python" })).not.toBeInTheDocument();

    await user.click(menu);
    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    await user.click(await within(drawer).findByRole("link", { name: "Recette de crêpes" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument());
    expect(screen.getByTestId("location")).toHaveTextContent("/c/2");
  });

  it("the drawer closes with its button, and the layout has no accessibility error", async () => {
    const user = userEvent.setup();
    phone();
    conversations(LIST);
    document.documentElement.lang = "fr";
    document.title = "Llamatch";
    renderAppAt("/");
    await user.click(await screen.findByRole("button", { name: "Ouvrir le menu" }));
    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    await within(drawer).findByRole("link", { name: "Tri en Python" });
    // The tooltip of the focused button is drawn at the root of the page, outside landmarks:
    // axe's "region" best-practice rule (not a WCAG criterion) is off for this check only.
    const results = await axe.run(
      { exclude: [['[data-testid="location"]']] },
      { resultTypes: ["violations"], rules: { region: { enabled: false } } },
    );
    expect(
      results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
    ).toEqual([]);
    await user.click(within(drawer).getByRole("button", { name: "Fermer le menu" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument());
  });
});

describe("snapshots in both themes", () => {
  it.each(["light", "dark"])("buttons and badges, %s theme", (theme) => {
    const { container } = render(
      <div data-theme={theme}>
        <Button>Envoyer</Button>
        <Button variant="secondary">Annuler</Button>
        <Button variant="danger">Supprimer</Button>
        <Badge tone="accent">Nouveau</Badge>
        <Badge tone="warning">Lent</Badge>
      </div>,
    );
    expect(container.firstChild).toMatchSnapshot();
  });
});
