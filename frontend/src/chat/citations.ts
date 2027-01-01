import { createContext, useContext } from "react";
import type { ElementContent, Root } from "hast";
import { SKIP, visit } from "unist-util-visit";
import type { FoundPassage } from "../api/documents.ts";

/** A passage given to the model for an answer (step 48, answer metadata `sources`). */
export interface Source extends FoundPassage {
  /** The number the model cites it with: « [1] ». */
  n: number;
}

export function sourcesOf(metadata: Record<string, unknown>): Source[] {
  return Array.isArray(metadata.sources) ? (metadata.sources as Source[]) : [];
}

/** The sources of the answer being shown, and what a click on one does. */
export const SourcesContext = createContext<{
  sources: Source[];
  open: (source: Source) => void;
}>({ sources: [], open: () => undefined });

export const useSources = () => useContext(SourcesContext);

// "[1]", "[1, 3]"; a space before it goes away with it.
const CITATION = /[ \t]?\[(\d+(?:\s*,\s*\d+)*)\]/g;
const NOT_INSIDE = new Set(["code", "pre", "a"]);

/** The numbers cited in a text (code left aside), in the order of the text. */
export function citedNumbers(text: string): number[] {
  const prose = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, "");
  const found = [...prose.matchAll(CITATION)].flatMap((m) => m[1].split(",").map(Number));
  return [...new Set(found)];
}

/** Turns « [n] » into a button, only for the numbers that are sources of the answer. The
 * button is drawn by the `button` component of Markdown.tsx. */
export function rehypeCitations({ numbers }: { numbers: Set<number> }) {
  return (tree: Root) => {
    visit(tree, (node, index, parent) => {
      if (node.type === "element" && NOT_INSIDE.has(node.tagName)) return SKIP;
      if (node.type !== "text" || !parent || index === undefined) return;
      const parts: ElementContent[] = [];
      let end = 0;
      for (const match of node.value.matchAll(CITATION)) {
        const cited = match[1].split(",").map(Number);
        if (!cited.every((n) => numbers.has(n))) continue;
        parts.push({ type: "text", value: node.value.slice(end, match.index) });
        for (const n of cited) {
          parts.push({
            type: "element",
            tagName: "button",
            properties: { dataSource: String(n) },
            children: [{ type: "text", value: String(n) }],
          });
        }
        end = match.index + match[0].length;
      }
      if (!parts.length) return;
      parts.push({ type: "text", value: node.value.slice(end) });
      parent.children.splice(index, 1, ...parts);
      return [SKIP, index + parts.length];
    });
  };
}
