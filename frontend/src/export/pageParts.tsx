/**
 * What the page of a conversation is made of (step 66): plain elements, turned into text by
 * conversationPage.tsx. Nothing here runs in the page: no hook, no button, no link to Llamatch.
 */
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import type { Components } from "react-markdown";
import { toolRounds } from "../api/chat.ts";
import type { ArtifactDetail } from "../api/artifacts.ts";
import { type Attachment, isImageType } from "../api/attachments.ts";
import type { Conversation, Message } from "../api/conversations.ts";
import { answerPersona } from "../api/personas.ts";
import { parseTable, type TableData } from "../artifacts/tableData.ts";
import { type Card, cardAsText } from "../cards/cardData.ts";
import { citedNumbers, type Source, SourcesContext, sourcesOf } from "../chat/citations.ts";
import { fileTypeLabel, formatSize } from "../chat/fileLabels.ts";
import Markdown from "../chat/markdown/Markdown.tsx";
import { codeText, languageOf } from "../chat/markdown/codeText.ts";
import { passagePlace } from "../documents/passagePlace.ts";
import { formatDate } from "../i18n/format.ts";
import {
  answerPieces,
  answerTexts,
  artifactKey,
  chartKey,
  type Picture,
  pictureKey,
  type Piece,
  type Ready,
} from "./answerPieces.ts";

type PartsProps = { ready: Ready; t: TFunction<"chat">; lang: string };

const DATA_IMAGE = /^data:image\//i;

/** Markdown without what only works in Llamatch. */
function plainMarkdown(anchor: string): Components {
  return {
    pre({ node, children }) {
      const code = node?.children[0];
      const classes = code?.type === "element" ? code.properties.className : undefined;
      const language = languageOf(Array.isArray(classes) ? classes.join(" ") : undefined);
      if (codeText(code) === "") return null;
      return (
        <figure className="code">
          {language && <figcaption>{language}</figcaption>}
          <pre>{children}</pre>
        </figure>
      );
    },
    img({ src, alt }) {
      if (typeof src === "string" && DATA_IMAGE.test(src)) return <img src={src} alt={alt ?? ""} />;
      // Never loaded by the page: a link, when it leads somewhere.
      return typeof src === "string" && /^https?:\/\//i.test(src) ? (
        <a href={src} rel="noopener noreferrer">{alt || src}</a>
      ) : (
        <>{alt}</>
      );
    },
    button({ node }) {
      const n = Number(node?.properties.dataSource);
      return <a className="citation" href={`#${anchor}-${n}`}>[{n}]</a>;
    },
  };
}

function PictureView({ picture, title }: { picture: Picture; title: string }) {
  return (
    <figure className="picture">
      <img src={picture.data} alt={title} width={Math.round(picture.width / 2)} />
      <figcaption>{title}</figcaption>
    </figure>
  );
}

function CodeView({ title, content }: { title: string; content: string }) {
  return (
    <figure className="code">
      <figcaption>{title}</figcaption>
      <pre>
        <code>{content}</code>
      </pre>
    </figure>
  );
}

function TableView({ title, table }: { title: string; table: TableData }) {
  return (
    <figure className="markdown">
      <figcaption>{title}</figcaption>
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>{table.columns.map((name, i) => <th key={i}>{name}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function readTable(content: string): TableData | null {
  try {
    return parseTable(content);
  } catch {
    return null;
  }
}

function ArtifactView({ artifact, ready }: { artifact: ArtifactDetail; ready: Ready }) {
  const { type, content, title } = artifact;
  const picture = ready.pictures.get(pictureKey(type, content));
  if (picture) return <PictureView picture={picture} title={title} />;
  if (type === "markdown")
    return (
      <section className="document">
        <p className="document-title">{title}</p>
        <Markdown replace={plainMarkdown("")}>{content}</Markdown>
      </section>
    );
  const table = type === "table" ? readTable(content) : null;
  if (table) return <TableView title={title} table={table} />;
  return <CodeView title={title} content={content} />; // code, or what could not be drawn
}

function CardView({ card, chart, t, lang }: { card: Card; chart?: Picture; t: TFunction<"chat">; lang: string }) {
  if (chart) return <PictureView picture={chart} title={card.data.title} />;
  return <div className="card">{cardAsText(card, t, lang)}</div>;
}

function PieceView({ piece, markdown, ready, t, lang }: { piece: Piece; markdown: Components } & PartsProps): ReactNode {
  switch (piece.kind) {
    case "text":
      return <Markdown replace={markdown}>{piece.text}</Markdown>;
    case "card":
      return <CardView card={piece.card} chart={ready.pictures.get(chartKey(piece.card))} t={t} lang={lang} />;
    case "visual": {
      const picture = ready.pictures.get(pictureKey(piece.type, piece.content));
      return picture ? (
        <PictureView picture={picture} title={piece.title} />
      ) : (
        <CodeView title={piece.title} content={piece.content} />
      );
    }
    case "artifact": {
      const artifact = ready.artifacts.get(artifactKey(piece.id, piece.version));
      return artifact ? <ArtifactView artifact={artifact} ready={ready} /> : <p className="note">{t("artifact.unknown")}</p>;
    }
  }
}

function readableJson(text: string) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function SourceList({ sources, text, anchor, t, place }: {
  sources: Source[];
  text: string;
  anchor: string;
  t: TFunction<"chat">;
  place: TFunction<"documents">;
}) {
  const cited = new Set(citedNumbers(text));
  const shown = sources.filter((s) => cited.has(s.n));
  if (!shown.length) return null;
  return (
    <div className="sources">
      <p>{t("sources.cited")}</p>
      <ul>
        {shown.map((s) => (
          <li key={s.n} id={`${anchor}-${s.n}`}>
            [{s.n}]{" "}
            {s.url && /^https?:\/\//i.test(s.url) ? (
              <a href={s.url} rel="noopener noreferrer">{s.name}</a>
            ) : (
              s.name
            )}
            {passagePlace(s, place) && ` · ${passagePlace(s, place)}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Answer({ message, documents, ...parts }: { message: Message; documents: TFunction<"documents"> } & PartsProps) {
  const { t } = parts;
  const rounds = toolRounds(message.metadata);
  const sources = sourcesOf(message.metadata);
  const anchor = `s${message.id}`;
  const markdown = plainMarkdown(anchor);
  const write = (text: string) =>
    answerPieces(text).map((piece, i) => <PieceView key={i} piece={piece} markdown={markdown} {...parts} />);
  const persona = answerPersona(message.metadata);
  const error = typeof message.metadata.error === "string" ? message.metadata.error : null;
  return (
    <article className="answer">
      <p className="author">{[persona?.name, message.model].filter(Boolean).join(" · ") || t("message.answer")}</p>
      <SourcesContext.Provider value={{ sources, open: () => undefined }}>
        {message.reasoning && (
          <details>
            <summary>{t("reasoning.title")}</summary>
            <div className="plain">{message.reasoning}</div>
          </details>
        )}
        {rounds.map((round, i) => (
          <div key={i} className="round">
            {write(round.content)}
            {round.calls.map((call) => (
              <details key={call.id}>
                <summary>
                  <code>{call.name}</code> · {t(`calls.status.${call.status}`)}
                </summary>
                <pre>{readableJson(call.arguments)}</pre>
                {call.result && <pre>{call.result}</pre>}
              </details>
            ))}
          </div>
        ))}
        {write(message.content)}
      </SourcesContext.Provider>
      <SourceList sources={sources} text={answerTexts(message).join("\n\n")} anchor={anchor} t={t} place={documents} />
      {message.status === "interrupted" && <p className="note">{t("message.interrupted")}</p>}
      {message.status === "error" && (
        <p className="note">{error ? t("message.failed_reason", { error }) : t("message.failed")}</p>
      )}
    </article>
  );
}

function AttachmentView({ file, image }: { file: Attachment; image?: string }) {
  if (image && isImageType(file.mime_type)) return <img src={image} alt={file.filename} />;
  return (
    <span className="file">
      {[file.filename, fileTypeLabel(file.mime_type, file.filename), formatSize(file.size)].join(" · ")}
    </span>
  );
}

function Question({ message, ready }: { message: Message; ready: Ready }) {
  return (
    <section className="question">
      {message.attachments.length > 0 && (
        <div className="files">
          {message.attachments.map((file) => (
            <AttachmentView key={file.id} file={file} image={ready.images.get(file.id)} />
          ))}
        </div>
      )}
      {message.content && <div className="plain bubble">{message.content}</div>}
    </section>
  );
}

/** The branch being shown, from the first message to the last. */
export function ConversationBody({ conversation, documents, exportedOn, ...parts }: {
  conversation: Conversation;
  documents: TFunction<"documents">;
  exportedOn: string;
} & PartsProps) {
  return (
    <main>
      <header>
        <h1>{conversation.title}</h1>
        <p>
          {formatDate(conversation.created_at, { dateStyle: "long" })} · {exportedOn}
        </p>
      </header>
      {conversation.messages.map((message) =>
        message.role === "user" ? (
          <Question key={message.id} message={message} ready={parts.ready} />
        ) : message.role === "assistant" ? (
          <Answer key={message.id} message={message} documents={documents} {...parts} />
        ) : (
          <p key={message.id} className="note">{message.content}</p>
        ),
      )}
    </main>
  );
}
