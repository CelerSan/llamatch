import { useTranslation } from "react-i18next";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { type Attachment, attachmentUrl, thumbnailUrl } from "../api/attachments.ts";
import { messageCommand } from "../api/commands.ts";
import { toolRounds, type TruncatedFile } from "../api/chat.ts";
import type { Message } from "../api/conversations.ts";
import CommandMessage from "../commands/CommandMessage.tsx";
import Badge from "../components/ui/Badge.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import AttachmentCard from "./AttachmentCard.tsx";
import { sourcesOf } from "./citations.ts";
import EditBox from "./EditBox.tsx";
import { formatTokens } from "./fileBudget.ts";
import { withoutReferences } from "../api/artifacts.ts";
import { withoutVisuals } from "../artifacts/visualText.ts";
import { AnswerCardsContext, savedChecks } from "../cards/answerCards.ts";
import { cardsOf, withoutCards } from "../cards/cardData.ts";
import { CitedDocuments, ConsultedDocuments, SourcesProvider } from "./AnswerSources.tsx";
import AnswerText from "./AnswerText.tsx";
import {
  ArtifactProblemsContext,
  problemsOf,
} from "./artifactProblemsContext.ts";
import ArtifactCard from "./ArtifactCard.tsx";
import { useArtifacts } from "./artifactsContext.ts";
import { writingArtifact } from "./writingArtifact.ts";
import { AnswerActions, QuestionActions } from "./MessageActions.tsx";
import ReasoningBlock from "./ReasoningBlock.tsx";
import ToolCallsBlock from "./ToolCallsBlock.tsx";
import { useSpeech } from "./useSpeech.ts";
import VariantNav from "./VariantNav.tsx";

type MessageViewProps = {
  message: Message;
  /** The last of the thread: its actions are always shown. */
  last?: boolean;
  /** Shows another variant of this message (its latest continuation). */
  onSelectVariant?: (messageId: number) => void;
  /** Writes a new variant of this answer. */
  onRegenerate?: (message: Message) => void;
  /** Sends an edited version of this question (a new branch). */
  onEdit?: (message: Message, text: string, attachments: Attachment[]) => void;
  /** Copies the branch down to this message into a new conversation. */
  onDuplicate?: (messageId: number) => void;
  /** An answer is being written: variants and regeneration wait. */
  busy?: boolean;
};

/** One message of the thread. The user's: a bubble on the right. The assistant's: its reasoning
 * (foldable) and its text across the reading column. Both end with their action buttons; the
 * model and the figures are in the "…" menu of the answer. Answers are rendered as Markdown. */
export default function MessageView({
  message,
  last = false,
  onSelectVariant,
  onRegenerate,
  onEdit,
  onDuplicate,
  busy = false,
}: MessageViewProps) {
  const { t, i18n } = useTranslation("chat");
  const duplicateHere =
    onDuplicate && !busy && message.id > 0
      ? () => onDuplicate(message.id)
      : undefined;
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const artifacts = useArtifacts();
  // Read aloud and copied without the artifact references (step 34): their title instead.
  const plainText =
    message.role === "assistant"
      ? withoutReferences(
          withoutCards(withoutVisuals(message.content), t, i18n.language),
          (id) => artifacts.get(id)?.title,
        )
      : message.content;
  const speech = useSpeech(`message-${message.id}`, plainText);
  const variants = onSelectVariant ? (
    <VariantNav
      position={message.sibling_position}
      ids={message.sibling_ids}
      onSelect={onSelectVariant}
      disabled={busy}
    />
  ) : null;
  if (message.role === "user") {
    if (editing && onEdit) {
      return (
        <div className="flex flex-col items-end" data-role="user-message">
          <EditBox
            initial={message.content}
            attachments={message.attachments}
            onCancel={() => {
              setEditing(false);
              requestAnimationFrame(() => editRef.current?.focus());
            }}
            onSend={(text, attachments) => {
              setEditing(false);
              onEdit(message, text, attachments);
            }}
          />
        </div>
      );
    }
    const command = messageCommand(message.metadata); // step 62
    return (
      <div className="group/message flex flex-col items-end gap-1" data-role="user-message">
        {message.attachments.length > 0 && (
          <ul
            className="flex max-w-[85%] flex-wrap justify-end gap-2"
            aria-label={t("message.sent_files")}
          >
            {message.attachments.map((file) => (
              <li key={file.id}>
                <AttachmentCard
                  name={file.filename}
                  mimeType={file.mime_type}
                  size={file.size}
                  preview={thumbnailUrl(file)}
                  href={attachmentUrl(file.id)}
                />
              </li>
            ))}
          </ul>
        )}
        {message.content && (
          <div
            className="max-w-[85%] rounded-xl bg-surface-hover px-4 py-2 whitespace-pre-wrap text-fg"
            data-role="user"
          >
            {command ? (
              <CommandMessage command={command} content={message.content} />
            ) : (
              message.content
            )}
          </div>
        )}
        <QuestionActions
          text={message.content}
          onEdit={onEdit && !busy && message.id > 0 ? () => setEditing(true) : undefined}
          editRef={editRef}
          versions={variants}
        />
      </div>
    );
  }

  if (message.role === "system") {
    return (
      <p className="text-center text-sm text-fg-muted" data-role="system">
        {message.content}
      </p>
    );
  }

  const error =
    typeof message.metadata.error === "string" ? message.metadata.error : null;
  const trimmed = Number(message.metadata.trimmed_messages) || 0;
  const maxContext = Number(message.metadata.max_context) || 0;
  const truncatedFiles = Array.isArray(message.metadata.truncated_files)
    ? (message.metadata.truncated_files as TruncatedFile[])
    : [];
  const rounds = toolRounds(message.metadata);
  // Step 39b: the cards of the answer, numbered as the server numbers them.
  const answerCards = {
    messageId: message.id,
    cards: cardsOf([...rounds.map((round) => round.content), message.content]),
    checks: savedChecks(message.metadata),
  };
  const problems = problemsOf(message.metadata);
  const sources = sourcesOf(message.metadata); // step 48
  const documentsError =
    typeof message.metadata.documents_error === "string" ? message.metadata.documents_error : null;
  const writing =
    message.status === "streaming" ? writingArtifact(message.metadata) : null;
  return (
    <article
      className="group/message space-y-3"
      data-role="assistant"
      aria-label={t("message.answer")}
    >
      {trimmed > 0 && (
        <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            {t("message.trimmed", { count: trimmed })}
            {maxContext > 0
              ? t("message.context_limit", { tokens: formatTokens(maxContext) })
              : "."}
          </span>
        </p>
      )}
      {truncatedFiles.map((file) => (
        <p
          key={file.name}
          className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning"
        >
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            {t("message.file_cut", {
              name: file.name,
              kept: formatTokens(file.kept_tokens),
              total: formatTokens(file.total_tokens),
            })}
          </span>
        </p>
      ))}
      {message.reasoning && (
        <ReasoningBlock
          reasoning={message.reasoning}
          thinking={message.status === "streaming" && !message.content}
          durationMs={
            typeof message.metadata.reasoning_ms === "number"
              ? message.metadata.reasoning_ms
              : null
          }
        />
      )}
      <SourcesProvider sources={sources}>
      <ConsultedDocuments error={documentsError} />
      <ArtifactProblemsContext.Provider value={problems}>
        <AnswerCardsContext.Provider value={answerCards}>
        {rounds.map((round, index) => (
          <div key={index} className="space-y-3">
            {round.content && <AnswerText content={round.content} />}
            <ToolCallsBlock calls={round.calls} />
          </div>
        ))}
        {message.content && <AnswerText content={message.content} />}
        </AnswerCardsContext.Provider>
      </ArtifactProblemsContext.Provider>
      {message.status !== "streaming" && (
        <CitedDocuments
          text={[...rounds.map((round) => round.content), message.content].join("\n\n")}
        />
      )}
      </SourcesProvider>
      {writing && (
        <ArtifactCard
          id={writing.id}
          writing={{
            title: writing.title,
            type: writing.artifact_type,
            chars: writing.chars,
          }}
        />
      )}
      {message.status === "streaming" && (
        <div className="flex items-center gap-2 text-sm text-fg-muted">
          <Spinner size={20} label={null} />
          {t("message.streaming")}
        </div>
      )}
      {message.status === "error" && (
        <div className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            {error
              ? t("message.failed_reason", { error })
              : t("message.failed")}
          </span>
        </div>
      )}
      {message.status === "interrupted" && <Badge tone="warning">{t("message.interrupted")}</Badge>}
      <AnswerActions
        message={message}
        text={plainText}
        last={last}
        onRegenerate={onRegenerate && !busy && message.id > 0 ? () => onRegenerate(message) : undefined}
        onDuplicate={duplicateHere}
        speech={message.status !== "streaming" && plainText.trim() ? speech : undefined}
        versions={variants}
      />
    </article>
  );
}
