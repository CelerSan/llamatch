import { useTranslation } from "react-i18next";
import { Copy, CopyPlus, Ellipsis, LoaderCircle, RefreshCw, Square, SquarePen, Volume2 } from "lucide-react";
import type { ReactNode } from "react";
import type { Message } from "../api/conversations.ts";
import { cn } from "../components/ui/cn.ts";
import DropdownMenu from "../components/ui/DropdownMenu.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import AnswerDetails from "./AnswerDetails.tsx";
import type { SpeechState } from "./speechPlayer.ts";

/** Reading aloud of an answer: its state, and whether the server can read at all. */
export type SpeechControl = { enabled: boolean; state: SpeechState; onToggle: () => void };

/** Shown when the message (the "group/message" around it) is pointed at, or holds the keyboard
 * focus or an open menu. Always shown where nothing can be pointed at: phones, touch screens. */
const ON_HOVER =
  "opacity-0 transition-opacity group-hover/message:opacity-100 group-focus-within/message:opacity-100 " +
  "has-data-[state=open]:opacity-100 max-md:opacity-100 [@media(hover:none)]:opacity-100";

function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation(["chat", "common"]);
  const notify = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      notify({ title: t("actions.copied_clipboard"), tone: "success" });
    } catch {
      notify({ title: t("actions.copy_failed"), tone: "error" });
    }
  };
  return (
    <IconButton
      label={t("common:actions.copy")}
      icon={<Copy size={18} aria-hidden />}
      onClick={() => void copy()}
    />
  );
}

/** Under a question: copy and edit, when it is pointed at; its versions stay visible. */
export function QuestionActions({
  text,
  onEdit,
  editRef,
  versions,
}: {
  text: string;
  /** Opens the in-place editor (undefined: not available now). */
  onEdit?: () => void;
  editRef?: React.Ref<HTMLButtonElement>;
  versions: ReactNode;
}) {
  const { t } = useTranslation("common");
  return (
    <div className="flex items-center">
      <div className={cn("flex items-center", ON_HOVER)}>
        <CopyButton text={text} />
        <IconButton
          ref={editRef}
          label={t("actions.edit")}
          icon={<SquarePen size={18} aria-hidden />}
          disabled={!onEdit}
          onClick={onEdit}
        />
      </div>
      {versions}
    </div>
  );
}

/** Under an answer: copy, regenerate, and "…" (read aloud, duplicate, details). Always shown
 * under the last one; under the others, when they are pointed at (their versions stay). */
export function AnswerActions({
  message,
  text,
  last,
  onRegenerate,
  onDuplicate,
  speech,
  versions,
}: {
  message: Message;
  /** What is copied. */
  text: string;
  last: boolean;
  /** Writes a new variant of this answer (undefined: not available now). */
  onRegenerate?: () => void;
  /** Copies the branch down to this message into a new conversation. */
  onDuplicate?: () => void;
  /** Reads it aloud (absent: nothing to read). */
  speech?: SpeechControl;
  versions: ReactNode;
}) {
  const { t } = useTranslation("chat");
  const reading = !!speech && speech.state !== "idle";
  return (
    <div className="-ml-2.5 flex flex-wrap items-center">
      {/* Before the hidden buttons, so that it does not seem to float. */}
      {!last && versions}
      {reading && (
        // Stopping must stay one click away.
        <IconButton
          label={t("actions.stop_reading")}
          icon={
            speech.state === "loading" ? (
              <LoaderCircle size={18} aria-hidden className="animate-spin" />
            ) : (
              <Square size={16} aria-hidden fill="currentColor" />
            )
          }
          onClick={speech.onToggle}
        />
      )}
      <div className={cn("flex items-center", !last && ON_HOVER)}>
        <CopyButton text={text} />
        <IconButton
          label={t("actions.regenerate")}
          icon={<RefreshCw size={18} aria-hidden />}
          disabled={!onRegenerate}
          onClick={onRegenerate}
        />
        {last && versions}
        <DropdownMenu
          trigger={
            <IconButton
              label={t("actions.more")}
              icon={<Ellipsis size={18} aria-hidden />}
              className="data-[state=open]:bg-surface-hover data-[state=open]:text-fg"
            />
          }
          items={[
            ...(speech && !reading
              ? [
                  {
                    label: speech.enabled ? t("actions.read_aloud") : t("actions.read_aloud_off"),
                    icon: <Volume2 aria-hidden />,
                    disabled: !speech.enabled,
                    onSelect: speech.onToggle,
                  },
                ]
              : []),
            {
              label: t("actions.duplicate"),
              icon: <CopyPlus aria-hidden />,
              disabled: !onDuplicate,
              onSelect: () => onDuplicate?.(),
            },
          ]}
          note={<AnswerDetails message={message} />}
        />
      </div>
    </div>
  );
}
