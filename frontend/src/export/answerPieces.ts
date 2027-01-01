import { type ArtifactDetail, type ArtifactType, splitReferences } from "../api/artifacts.ts";
import { toolRounds } from "../api/chat.ts";
import type { Message } from "../api/conversations.ts";
import { splitVisuals, visualType } from "../artifacts/visualText.ts";
import { type Card, splitCards } from "../cards/cardData.ts";

/** What an answer is made of, in order (the same cutting as chat/AnswerText.tsx). */
export type Piece =
  | { kind: "text"; text: string }
  | { kind: "visual"; title: string; type: ArtifactType; content: string }
  | { kind: "card"; card: Card }
  | { kind: "artifact"; id: string; version: number };

export function answerPieces(content: string): Piece[] {
  return splitVisuals(content).flatMap((part): Piece[] => {
    if (part.kind === "visual") {
      const title = part.title.replace(/_/g, " ");
      return [{ kind: "visual", title, type: visualType(part.content), content: part.content }];
    }
    return splitCards(part.text).flatMap((inner): Piece[] => {
      if (inner.kind === "card") return inner.card ? [{ kind: "card", card: inner.card }] : [];
      return splitReferences(inner.text).filter((p) => p.kind === "artifact" || p.text.trim() !== "");
    });
  });
}

/** A drawing, twice as large as it is shown. */
export type Picture = { data: string; width: number; height: number };

/** What was read and drawn beforehand. */
export interface Ready {
  /** By artifactKey(). */
  artifacts: Map<string, ArtifactDetail>;
  /** By pictureKey(); missing: it could not be drawn. */
  pictures: Map<string, Picture>;
  /** Attached images, by attachment: data addresses. */
  images: Map<number, string>;
}

export const artifactKey = (id: string, version: number) => `${id}:v${version}`;
export const pictureKey = (type: string, content: string) => `${type}\n${content}`;

/** The texts of an answer: what it wrote between its tools, then its end. */
export const answerTexts = (message: Message) => [
  ...toolRounds(message.metadata).map((round) => round.content),
  message.content,
];

/** The chart of a card is drawn like an artifact. */
export const chartKey = (card: Card) => pictureKey("card", JSON.stringify(card.data));
