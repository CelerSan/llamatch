import { splitReferences } from "../api/artifacts.ts";
import { splitVisuals } from "../artifacts/visualText.ts";
import CardBlock from "../cards/CardBlock.tsx";
import { splitCards } from "../cards/cardData.ts";
import ArtifactCard from "./ArtifactCard.tsx";
import Markdown from "./markdown/Markdown.tsx";
import VisualBlock from "./VisualBlock.tsx";

/** Text and artifact references: a card in place of each "[[artifact:art_x:v2]]" (step 34). */
function TextWithCards({ text }: { text: string }) {
  const parts = splitReferences(text);
  if (parts.length === 1 && parts[0].kind === "text")
    return <Markdown>{text}</Markdown>;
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

/** Text with its structured cards drawn in place (step 39a). */
function TextWithBlocks({ text }: { text: string }) {
  const parts = splitCards(text);
  if (parts.length === 1 && parts[0].kind === "text")
    return <TextWithCards text={text} />;
  return (
    <>
      {parts.map((part, index) =>
        part.kind === "card" ? (
          <CardBlock key={index} card={part.card} raw={part.raw} />
        ) : part.text.trim() ? (
          <TextWithBlocks key={index} text={part.text} />
        ) : null,
      )}
    </>
  );
}

/** An answer's text as Markdown, with its artifact cards (step 34) and its visuals drawn in
 * place (step 36a). */
export default function AnswerText({ content }: { content: string }) {
  const parts = splitVisuals(content);
  if (parts.length === 1 && parts[0].kind === "text")
    return <TextWithBlocks text={content} />;
  return (
    <>
      {parts.map((part, index) =>
        part.kind === "visual" ? (
          <VisualBlock
            key={index}
            title={part.title}
            content={part.content}
            state={part.state}
          />
        ) : part.text.trim() ? (
          <TextWithBlocks key={index} text={part.text} />
        ) : null,
      )}
    </>
  );
}
