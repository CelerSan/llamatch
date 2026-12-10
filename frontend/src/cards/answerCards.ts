import { createContext, useContext } from "react";

/** The answer the cards being drawn belong to (step 39b): a « steps » card keeps its ticked
 * boxes with it. */
export interface AnswerCards {
  /** The saved answer (0 or less: still being written, nothing kept). */
  messageId: number;
  /** The JSON of each card of the answer, numbered as the server numbers them. */
  cards: string[];
  /** The ticked boxes kept with the answer, by card number. */
  checks: Record<string, boolean[]>;
}

export const AnswerCardsContext = createContext<AnswerCards | null>(null);

export const useAnswerCards = () => useContext(AnswerCardsContext);

/** The ticked boxes of the answer's metadata (anything unexpected is dropped). */
export function savedChecks(metadata: Record<string, unknown>): Record<string, boolean[]> {
  const raw = metadata.card_checks;
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      (entry): entry is [string, boolean[]] =>
        Array.isArray(entry[1]) && entry[1].every((v) => typeof v === "boolean"),
    ),
  );
}
