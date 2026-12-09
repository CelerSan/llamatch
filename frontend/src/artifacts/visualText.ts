import type { ArtifactType } from "../api/artifacts.ts";

/**
 * Visuals (step 36a) are kept in the answer's text in a form only Llamatch writes
 * (backend/llamatch/visuals.py):
 *
 *     [[visual:Short title]]
 *     …SVG, an HTML fragment or Mermaid…
 *     [[/visual]]            ([[/visual:incomplete]]: never closed, or too long)
 *
 * While the answer streams, a visual without its end is still being written.
 */

export type VisualState = "writing" | "done" | "incomplete";

export type VisualPart = { kind: "visual"; title: string; content: string; state: VisualState };
export type TextOrVisual = { kind: "text"; text: string } | VisualPart;

const START = "[[visual:";
const END = "\n[[/visual]]";
const END_INCOMPLETE = "\n[[/visual:incomplete]]";

/** The next start of a visual (at the beginning of a line), from `from`; -1: none. */
function nextStart(content: string, from: number) {
  let index = content.indexOf(START, from);
  while (index > 0 && content[index - 1] !== "\n") index = content.indexOf(START, index + 1);
  return index;
}

/** An answer cut into its text and its visuals, in order. */
export function splitVisuals(content: string): TextOrVisual[] {
  const parts: TextOrVisual[] = [];
  let last = 0;
  for (let start = nextStart(content, 0); start >= 0; start = nextStart(content, last)) {
    if (start > last) parts.push({ kind: "text", text: content.slice(last, start) });
    const titleEnd = content.indexOf("]]\n", start);
    if (titleEnd < 0) {
      // The opening line is still arriving.
      parts.push({ kind: "visual", title: content.slice(start + START.length).split("]")[0], content: "", state: "writing" });
      return parts;
    }
    const title = content.slice(start + START.length, titleEnd);
    const body = titleEnd + 3;
    const ends = [END, END_INCOMPLETE]
      .map((end) => ({ end, at: content.indexOf(end, body - 1) }))
      .filter((found) => found.at >= 0)
      .sort((a, b) => a.at - b.at);
    if (!ends.length) {
      parts.push({ kind: "visual", title, content: content.slice(body), state: "writing" });
      return parts;
    }
    const { end, at } = ends[0];
    parts.push({
      kind: "visual",
      title,
      content: content.slice(body, Math.max(body, at)),
      state: end === END ? "done" : "incomplete",
    });
    last = at + end.length;
  }
  if (last < content.length) parts.push({ kind: "text", text: content.slice(last) });
  return parts;
}

const MERMAID_START =
  /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|gantt|pie|mindmap|timeline|journey|quadrantChart)\b/;

/** How a visual is drawn: SVG, Mermaid, or else an HTML fragment. */
export function visualType(content: string): ArtifactType {
  const start = content.trimStart();
  if (/^<svg[\s>]/i.test(start)) return "svg";
  if (MERMAID_START.test(start)) return "mermaid";
  return "html";
}

/** The answer without its visuals' content (for reading aloud and copying): their title. */
export function withoutVisuals(content: string) {
  return splitVisuals(content)
    .map((part) => (part.kind === "text" ? part.text : `« ${part.title.replace(/_/g, " ")} »`))
    .join("");
}
