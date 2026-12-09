import type { ArtifactType } from "../api/artifacts.ts";
import Markdown from "./markdown/Markdown.tsx";

/** Language of the coloured code of each type (highlight.js names). */
const LANGUAGES: Partial<Record<ArtifactType, string>> = {
  html: "html",
  svg: "xml",
  chartjs: "json",
  vegalite: "json",
  react: "javascript",
  markdown: "markdown",
  table: "plaintext",
  mermaid: "plaintext",
};

/** A fence longer than any run of backticks in the content, so it never ends early. */
function fence(content: string) {
  const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

/** An artifact's source, coloured, with a Copy button (the chat's code blocks). */
export default function ArtifactCodeView({
  type,
  content,
  language,
}: {
  type: ArtifactType;
  content: string;
  /** For the "code" type: the language, if known. */
  language?: string | null;
}) {
  const marks = fence(content);
  const name = (type === "code" ? language : LANGUAGES[type]) ?? "";
  return <Markdown>{`${marks}${name}\n${content}\n${marks}`}</Markdown>;
}
