import i18n from "../i18n/index.ts";

import { useTranslation } from "react-i18next";
import { Copy, CopyPlus, LoaderCircle, RefreshCw, RotateCcw, Square, SquarePen, Volume2 } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import type { SpeechState } from "./speechPlayer.ts";

type Action = { label: string; icon: ReactNode; onClick?: () => void };

/** Reading aloud of an answer: its state, and whether the server can read at all. */
export type SpeechControl = { enabled: boolean; state: SpeechState; onToggle: () => void };

/** Buttons under a message.
 * - question: copy, edit, retry (a new answer to this question);
 * - answer: copy, read aloud, regenerate, duplicate from here. */
export default function MessageActions({
  text,
  role,
  onRegenerate,
  onRetry,
  onEdit,
  onDuplicate,
  speech,
  className,
}: {
  text: string;
  role: "user" | "assistant";
  /** Writes a new variant of this answer (absent or undefined: not available now). */
  onRegenerate?: () => void;
  /** Question: writes a new answer to it (absent or undefined: not available now). */
  onRetry?: () => void;
  /** Opens the in-place editor of this question (absent or undefined: not available now). */
  onEdit?: () => void;
  /** Copies the branch down to this message into a new conversation. */
  onDuplicate?: () => void;
  /** Answer: reads it aloud (absent: no button). */
  speech?: SpeechControl;
  className?: string;
}) {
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
  const copyAction: Action = {
    label: t("common:actions.copy"),
    icon: <Copy size={16} aria-hidden />,
    onClick: () => void copy(),
  };
  const actions: Action[] =
    role === "user"
      ? [
          copyAction,
          { label: t("common:actions.edit"), icon: <SquarePen size={16} aria-hidden />, onClick: onEdit },
          { label: t("actions.retry"), icon: <RotateCcw size={16} aria-hidden />, onClick: onRetry },
        ]
      : [
          copyAction,
          ...(speech ? [speechAction(speech)] : []),
          { label: t("actions.regenerate"), icon: <RefreshCw size={16} aria-hidden />, onClick: onRegenerate },
          {
            label: t("actions.duplicate"),
            icon: <CopyPlus size={16} aria-hidden />,
            onClick: onDuplicate,
          },
        ];
  return (
    <div className={cn("flex items-center gap-0.5", className)}>
      {actions.map((action) => (
        <IconButton
          key={action.label.split(" (")[0]}
          label={action.label}
          icon={action.icon}
          size="sm"
          disabled={!action.onClick}
          onClick={action.onClick}
        />
      ))}
    </div>
  );
}

function speechAction({ enabled, state, onToggle }: SpeechControl): Action {
  if (!enabled) {
    return { label: i18n.t("chat:actions.read_aloud_off"), icon: <Volume2 size={16} aria-hidden /> };
  }
  if (state === "idle") {
    return { label: i18n.t("chat:actions.read_aloud"), icon: <Volume2 size={16} aria-hidden />, onClick: onToggle };
  }
  return {
    label: i18n.t("chat:actions.stop_reading"),
    icon:
      state === "loading" ? (
        <LoaderCircle size={16} aria-hidden className="animate-spin" />
      ) : (
        <Square size={14} aria-hidden fill="currentColor" />
      ),
    onClick: onToggle,
  };
}
