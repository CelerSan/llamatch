import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TFunction } from "i18next";
import i18n from "i18next";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { AnswerCardsContext } from "../src/cards/answerCards.ts";
import CardBlock from "../src/cards/CardBlock.tsx";
import {
  type Card,
  type ChartData,
  type ComparisonData,
  type EmailData,
  mailtoLink,
  type StepsData,
  cardAsText,
  type QuizData,
  type RecipeData,
  readCard,
  scaledQuantity,
  splitCards,
  withoutCards,
} from "../src/cards/cardData.ts";
import { chartCardConfig } from "../src/cards/chartConfig.ts";
import ToastProvider from "../src/components/ui/ToastProvider.tsx";
import { server } from "./server.ts";

const QUIZ: QuizData = {
  title: "Capitales",
  questions: [
    {
      question: "Côte d'Ivoire ?",
      options: ["Abidjan", "Yamoussoukro"],
      correct: "Yamoussoukro",
      explanation: "Depuis 1983.",
    },
    { question: "Sénégal ?", options: ["Dakar", "Thiès"], correct: "Dakar" },
    { question: "Ghana ?", options: ["Kumasi", "Accra"], correct: "Accra" },
  ],
};
const RECIPE: RecipeData = {
  title: "Alloco",
  servings: 4,
  ingredients: [
    { name: "plantains", quantity: 4 },
    { name: "huile", quantity: 500, unit: "ml" },
    { name: "piment" },
  ],
  steps: [{ text: "Frire.", minutes: 8 }, { text: "Servir." }],
};
const CHART: ChartData = {
  title: "Ventes",
  type: "bar",
  labels: ["Janvier", "Février", "Mars"],
  series: [{ name: "Ventes", values: [10, 20, 30] }],
};
const t = i18n.getFixedT("fr", "chat") as TFunction<"chat">;

function block(kind: string, data: unknown) {
  return `[[card:${kind}]]\n${JSON.stringify(data)}\n[[/card]]`;
}

function show(kind: Card["kind"], data: unknown) {
  return render(
    <ToastProvider>
      <CardBlock card={readCard(kind, JSON.stringify(data))} />
    </ToastProvider>,
  );
}

describe("cards in the answer's text (step 39a)", () => {
  it("cuts the text around its cards, in order", () => {
    const text = `Voici.\n\n${block("quiz", QUIZ)}\n\nEt :\n\n${block("chart", CHART)}\n\nFin.`;
    const parts = splitCards(text);
    expect(parts.map((p) => p.kind)).toEqual([
      "text",
      "card",
      "text",
      "card",
      "text",
    ]);
    expect(parts[1].kind === "card" && parts[1].card?.kind).toBe("quiz");
    expect(splitCards("Rien.")).toEqual([{ kind: "text", text: "Rien." }]);
    // Unreadable data: a card that says so, never half drawn.
    const broken = splitCards(`[[card:quiz]]\n{oups\n[[/card]]`);
    expect(broken[0]).toMatchObject({ kind: "card", card: null });
  });

  it("copies and reads the answer with its cards as text", () => {
    const text = withoutCards(
      `Voici.\n\n${block("recipe", RECIPE)}\n\nFin.`,
      t,
    );
    expect(text).toContain("Alloco");
    expect(text).toContain("- 500 ml huile");
    expect(text).toContain("1. Frire. (8 minutes)");
    expect(text).not.toContain("[[card");
    expect(cardAsText({ kind: "quiz", data: QUIZ }, t)).toContain(
      "   - Yamoussoukro (bonne réponse)",
    );
  });
});

describe("quiz card", () => {
  it("asks one question at a time and counts the score", async () => {
    const user = userEvent.setup();
    show("quiz", QUIZ);
    expect(screen.getByText("Question 1 sur 3")).toBeInTheDocument();
    expect(screen.queryByText("Sénégal ?")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yamoussoukro" }));
    expect(screen.getByText("Bonne réponse !")).toBeInTheDocument();
    expect(screen.getByText("Depuis 1983.")).toBeInTheDocument();
    // Answered: the other options cannot be chosen any more.
    expect(screen.getByRole("button", { name: "Abidjan" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Question suivante" }));
    await user.click(screen.getByRole("button", { name: "Thiès" }));
    expect(
      screen.getByText("Raté : la bonne réponse était « Dakar »."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Question suivante" }));
    await user.click(screen.getByRole("button", { name: "Accra" }));
    await user.click(screen.getByRole("button", { name: "Voir le score" }));
    expect(screen.getByText("Score : 2 / 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Recommencer" }));
    expect(screen.getByText("Question 1 sur 3")).toBeInTheDocument();
  });

  it("is played with the keyboard", async () => {
    const user = userEvent.setup();
    show("quiz", QUIZ);
    await user.tab(); // « Copier en texte »
    await user.tab();
    expect(screen.getByRole("button", { name: "Abidjan" })).toHaveFocus();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getByText("Bonne réponse !")).toBeInTheDocument();
  });
});

describe("recipe card", () => {
  it("recomputes the quantities with the servings", async () => {
    const user = userEvent.setup();
    show("recipe", RECIPE);
    const items = () =>
      within(screen.getAllByRole("list")[0])
        .getAllByRole("listitem")
        .map((li) => li.textContent);
    expect(items()).toEqual(["4 plantains", "500 ml huile", "piment"]);
    await user.click(
      screen.getByRole("button", { name: "Une portion de plus" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Une portion de plus" }),
    );
    expect(screen.getByText("6 portions")).toBeInTheDocument();
    expect(items()).toEqual(["6 plantains", "750 ml huile", "piment"]);
    expect(scaledQuantity(1, 4, 6)).toBe(1.5);
    expect(scaledQuantity(1, 3, 1)).toBe(0.3);
    expect(scaledQuantity(500, 4, 1)).toBe(125);
  });

  it("has a timer on the steps that have minutes", async () => {
    const user = userEvent.setup();
    show("recipe", RECIPE);
    expect(screen.getAllByRole("button", { name: /Minuteur/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Minuteur 8 min" }));
    expect(screen.getByRole("timer")).toHaveTextContent(/^(8:00|7:5\d)$/);
    await user.click(
      screen.getByRole("button", { name: "Mettre le minuteur en pause" }),
    );
    expect(
      screen.getByRole("button", { name: "Reprendre le minuteur" }),
    ).toBeInTheDocument();
  });
});

describe("chart card", () => {
  it("has as many bars as values", async () => {
    const config = chartCardConfig(CHART, "light");
    expect(config.data.labels).toEqual(CHART.labels);
    expect(config.data.datasets).toHaveLength(1);
    expect(config.data.datasets[0].data).toEqual([10, 20, 30]);
    show("chart", CHART);
    // Its data, also for screen readers: one row per bar.
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(1 + 3));
    expect(
      screen.getByRole("img", { name: "Graphique : Ventes" }),
    ).toBeInTheDocument();
  });

  it("draws the points of a scatter chart", () => {
    const scatter: ChartData = {
      title: "N",
      type: "scatter",
      series: [{ name: "s", points: [{ x: 1, y: 2 }] }],
    };
    const config = chartCardConfig(scatter, "dark");
    expect(config.data.labels).toBeUndefined();
    expect(config.data.datasets[0].data).toEqual([{ x: 1, y: 2 }]);
  });
});

it("an unreadable card says so", () => {
  render(
    <ToastProvider>
      <CardBlock card={null} />
    </ToastProvider>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Cette carte ne peut pas être lue.",
  );
});

// --- step 39b: comparison, e-mail, steps ---------------------------------------------------

const COMPARISON: ComparisonData = {
  title: "Cuissons",
  items: [
    { name: "Vapeur", attributes: { Durée: "10 min", Gras: false } },
    { name: "Friture", attributes: { Durée: "5 min", Gras: true } },
  ],
};
const EMAIL: EmailData = {
  title: "Report",
  variants: [
    { label: "Formel", subject: "Report du 12 & 13", body: "Bonjour,\n\nC'est jeudi ?" },
    { subject: "On décale ?", body: "Salut !" },
  ],
};
const STEPS: StepsData = {
  title: "Installer",
  steps: [{ title: "Docker", text: "Installer Docker." }, { title: "Lancer" }, { title: "Ouvrir" }],
};

function inAnswer(card: Card, answer: { messageId: number; checks?: Record<string, boolean[]> }) {
  const raw = JSON.stringify(card.data);
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AnswerCardsContext.Provider
          value={{ messageId: answer.messageId, cards: ["{}", raw], checks: answer.checks ?? {} }}
        >
          <CardBlock card={card} raw={raw} />
        </AnswerCardsContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("comparison card (step 39b)", () => {
  it("shows the same attributes for every item, yes / no in words", () => {
    show("comparison", COMPARISON);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Vapeur",
      "Friture",
    ]);
    expect(within(table).getAllByRole("rowheader").map((h) => h.textContent)).toEqual([
      "Durée",
      "Gras",
    ]);
    const fat = within(table).getByRole("rowheader", { name: "Gras" }).closest("tr")!;
    expect(within(fat).getAllByRole("cell").map((c) => c.textContent)).toEqual(["non", "oui"]);
    expect(cardAsText({ kind: "comparison", data: COMPARISON }, t)).toContain("- Gras : oui");
  });
});

describe("e-mail card (step 39b)", () => {
  it("switches variants, copies and opens the mail app without any network call", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show("email", EMAIL);
    expect(screen.getByRole("tab", { name: "Formel" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Report du 12 & 13")).toBeInTheDocument();
    const open = screen.getByRole("link", { name: "Ouvrir dans ma messagerie" });
    expect(open).toHaveAttribute(
      "href",
      "mailto:?subject=Report%20du%2012%20%26%2013&body=Bonjour%2C%0A%0AC'est%20jeudi%20%3F",
    );
    // Second variant (no label: numbered), with the keyboard too.
    await user.click(screen.getByRole("tab", { name: "Variante 2" }));
    expect(screen.getByText("On décale ?")).toBeInTheDocument();
    expect(open).toHaveAttribute("href", "mailto:?subject=On%20d%C3%A9cale%20%3F&body=Salut%20!");
    screen.getByRole("tab", { name: "Variante 2" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Formel" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Copier" }));
    expect(writeText).toHaveBeenCalledWith("Objet : Report du 12 & 13\n\nBonjour,\n\nC'est jeudi ?");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(mailtoLink("a b", "c\nd")).toBe("mailto:?subject=a%20b&body=c%0Ad");
  });
});

describe("steps card (step 39b)", () => {
  it("shows the boxes kept with the answer", () => {
    inAnswer({ kind: "steps", data: STEPS }, { messageId: 7, checks: { "1": [true, false, true] } });
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false, true]);
    expect(screen.getByText("2 sur 3 fait(es)")).toBeInTheDocument();
  });

  it("saves the ticked boxes with the answer", async () => {
    const user = userEvent.setup();
    const saved: unknown[] = [];
    server.use(
      http.put("/api/messages/7/cards/1/checks", async ({ request }) => {
        saved.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    inAnswer({ kind: "steps", data: STEPS }, { messageId: 7 });
    await user.click(screen.getByRole("checkbox", { name: /Lancer/ }));
    await waitFor(() => expect(saved).toEqual([{ checked: [false, true, false] }]));
    expect(screen.getByText("1 sur 3 fait(es)")).toBeInTheDocument();
  });

  it("keeps nothing for an answer still being written", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    inAnswer({ kind: "steps", data: STEPS }, { messageId: -1 });
    await user.click(screen.getByRole("checkbox", { name: /Docker/ }));
    expect(screen.getByRole("checkbox", { name: /Docker/ })).toBeChecked();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
