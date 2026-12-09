import type { TFunction } from "i18next";

/**
 * Structured cards (step 39a) are kept in the answer's text in a form only Llamatch writes
 * (backend/llamatch/cards.py), their data checked by the server:
 *
 *     [[card:quiz]]
 *     {"title": …}
 *     [[/card]]
 *
 * The components draw text only, never HTML from the model.
 */

export type CardKind = "quiz" | "recipe" | "chart";

export interface QuizData {
  title: string;
  questions: {
    question: string;
    options: string[];
    correct: string;
    explanation?: string;
  }[];
}

export interface RecipeData {
  title: string;
  servings: number;
  ingredients: { name: string; quantity?: number; unit?: string }[];
  steps: { text: string; minutes?: number }[];
}

export interface ChartData {
  title: string;
  type: "bar" | "line" | "scatter";
  labels?: string[];
  series: {
    name: string;
    values?: number[];
    points?: { x: number; y: number }[];
  }[];
  x_label?: string;
  y_label?: string;
}

export type Card =
  | { kind: "quiz"; data: QuizData }
  | { kind: "recipe"; data: RecipeData }
  | { kind: "chart"; data: ChartData };

export type CardPart = { kind: "card"; card: Card | null; raw: string };
export type TextOrCard = { kind: "text"; text: string } | CardPart;

const BLOCK =
  /(?:^|\n)\[\[card:(quiz|recipe|chart)\]\]\n(.*?)\n\[\[\/card\]\]/gs;

/** A card's data (null when it cannot be read: never shown half). */
export function readCard(kind: string, json: string): Card | null {
  try {
    const data: unknown = JSON.parse(json);
    if (
      !data ||
      typeof data !== "object" ||
      typeof (data as { title?: unknown }).title !== "string"
    )
      return null;
    if (kind === "quiz" && Array.isArray((data as QuizData).questions))
      return { kind, data: data as QuizData };
    if (
      kind === "recipe" &&
      Array.isArray((data as RecipeData).ingredients) &&
      Array.isArray((data as RecipeData).steps)
    )
      return { kind, data: data as RecipeData };
    if (kind === "chart" && Array.isArray((data as ChartData).series))
      return { kind, data: data as ChartData };
  } catch {
    // shown as unreadable
  }
  return null;
}

/** An answer's text cut into its text and its cards, in order. */
export function splitCards(content: string): TextOrCard[] {
  const parts: TextOrCard[] = [];
  let last = 0;
  for (const match of content.matchAll(BLOCK)) {
    const start = match.index ?? 0;
    if (start > last)
      parts.push({ kind: "text", text: content.slice(last, start) });
    parts.push({
      kind: "card",
      card: readCard(match[1], match[2]),
      raw: match[2],
    });
    last = start + match[0].length;
  }
  if (last < content.length)
    parts.push({ kind: "text", text: content.slice(last) });
  return parts;
}

/** A quantity for `servings` people, from the recipe's (rounded so that it reads well). */
export function scaledQuantity(
  quantity: number,
  base: number,
  servings: number,
): number {
  const value = (quantity * servings) / base;
  if (value >= 10) return Math.round(value);
  return Math.round(value * 10) / 10;
}

/** The card as plain text (« Copier en texte », copying the answer, reading it aloud). */
export function cardAsText(
  card: Card,
  t: TFunction<"chat">,
  lang = "fr",
  servings?: number,
): string {
  const number = (value: number) => new Intl.NumberFormat(lang).format(value);
  if (card.kind === "quiz") {
    const lines = [card.data.title, ""];
    card.data.questions.forEach((q, i) => {
      lines.push(`${i + 1}. ${q.question}`);
      q.options.forEach((option) =>
        lines.push(
          `   - ${option}${option === q.correct ? ` (${t("card.answer")})` : ""}`,
        ),
      );
      if (q.explanation) lines.push(`   ${q.explanation}`);
    });
    return lines.join("\n");
  }
  if (card.kind === "recipe") {
    const people = servings ?? card.data.servings;
    const lines = [
      card.data.title,
      t("card.servings", { count: people }),
      "",
      `${t("card.ingredients")} :`,
    ];
    for (const item of card.data.ingredients) {
      const amount =
        item.quantity !== undefined
          ? `${number(scaledQuantity(item.quantity, card.data.servings, people))}${item.unit ? ` ${item.unit}` : ""} `
          : "";
      lines.push(`- ${amount}${item.name}`);
    }
    lines.push("", `${t("card.steps")} :`);
    card.data.steps.forEach((step, i) =>
      lines.push(
        `${i + 1}. ${step.text}${step.minutes ? ` (${t("card.minutes", { count: step.minutes })})` : ""}`,
      ),
    );
    return lines.join("\n");
  }
  const lines = [card.data.title];
  for (const series of card.data.series) {
    if (series.points)
      lines.push(
        `${series.name} : ${series.points.map((p) => `(${number(p.x)} ; ${number(p.y)})`).join(", ")}`,
      );
    else
      lines.push(
        `${series.name} : ${(series.values ?? []).map((v, i) => `${card.data.labels?.[i] ?? i + 1} ${number(v)}`).join(", ")}`,
      );
  }
  return lines.join("\n");
}

/** The answer with each card as text (copying the answer, reading it aloud). */
export function withoutCards(
  content: string,
  t: TFunction<"chat">,
  lang?: string,
) {
  return splitCards(content)
    .map((part) =>
      part.kind === "text"
        ? part.text
        : part.card
          ? `\n\n${cardAsText(part.card, t, lang)}\n\n`
          : "",
    )
    .join("");
}
