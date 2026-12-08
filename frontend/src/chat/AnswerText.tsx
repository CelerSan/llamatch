import { splitReferences } from "../api/artifacts.ts";
import ArtifactCard from "./ArtifactCard.tsx";
import Markdown from "./markdown/Markdown.tsx";

/** An answer's text as Markdown, with a card in place of each artifact reference
 * "[[artifact:art_x:v2]]" (step 34). */
export default function AnswerText({ content }: { content: string }) {
  const parts = splitReferences(content);
  if (parts.length === 1 && parts[0].kind === "text") return <Markdown>{content}</Markdown>;
  return (
    <>
      {parts.map((part, index) =>
        part.kind === "artifact" ? (
          <ArtifactCard key={index} id={part.id} version={part.version} />
        ) : part.text.trim() ? (
          <Markdown key={index}>{part.text}</Markdown>
        ) : null,
      )}
    </>
  );
}
