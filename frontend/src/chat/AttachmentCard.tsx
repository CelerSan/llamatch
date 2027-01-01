import { useTranslation } from "react-i18next";
import {
  FileAudio,
  FileCode,
  File as FileIcon,
  FileText,
  FileVideo,
  Presentation,
  TriangleAlert,
  X,
} from "lucide-react";
import { cn } from "../components/ui/cn.ts";
import Spinner from "../components/ui/Spinner.tsx";
import { formatTokens } from "./fileBudget.ts";
import { fileTypeLabel, formatSize } from "./fileLabels.ts";

type AttachmentCardProps = {
  name: string;
  mimeType?: string | null;
  size?: number | null;
  /** Thumbnail (images). */
  preview?: string | null;
  /** Text and code files: rough size of their text for the model. */
  tokens?: number | null;
  /** Videos: still images kept. */
  frames?: number | null;
  /** Where the file opens (in a new tab). */
  href?: string;
  uploading?: boolean;
  /** Shown while uploading (default « Envoi… »). */
  uploadingLabel?: string;
  error?: string | null;
  /** Shows a button to take the file off the message (before sending). */
  onRemove?: () => void;
};

/** A file joined to a message: thumbnail or icon, name, type and size. */
export default function AttachmentCard({
  name,
  mimeType,
  size,
  preview,
  tokens = null,
  frames = null,
  href,
  uploading = false,
  uploadingLabel,
  error = null,
  onRemove,
}: AttachmentCardProps) {
  const { t } = useTranslation("chat");
  const details = error
    ? error
    : uploading
      ? (uploadingLabel ?? t("files.uploading"))
      : [
          fileTypeLabel(mimeType, name),
          size ? formatSize(size) : null,
          frames ? `${frames} image${frames > 1 ? "s" : ""}` : null,
          tokens ? `≈ ${formatTokens(tokens)}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
  const body = (
    <>
      <span
        className={cn(
          "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md",
          error ? "bg-danger-soft text-danger" : "bg-surface-muted text-fg-muted",
        )}
      >
        {preview ? (
          <img src={preview} alt={name} loading="lazy" className="size-full object-cover" />
        ) : error ? (
          <TriangleAlert size={18} aria-hidden />
        ) : uploading ? (
          <Spinner size={18} label={t("files.uploading_named", { name })} />
        ) : mimeType?.startsWith("video/") ? (
          <FileVideo size={18} aria-hidden />
        ) : mimeType?.startsWith("audio/") ? (
          <FileAudio size={18} aria-hidden />
        ) : mimeType?.includes("presentationml") ? (
          <Presentation size={18} aria-hidden />
        ) : mimeType === "application/pdf" || mimeType?.includes("wordprocessingml") ? (
          <FileText size={18} aria-hidden />
        ) : mimeType?.startsWith("text/x-") || /\.(py|js|ts|tsx|jsx|rs|go|c|cpp|java|sh)$/i.test(name) ? (
          <FileCode size={18} aria-hidden />
        ) : mimeType?.startsWith("text/") ? (
          <FileText size={18} aria-hidden />
        ) : (
          <FileIcon size={18} aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-fg" title={name}>
          {name}
        </span>
        <span className={cn("block truncate text-xs", error ? "text-danger" : "text-fg-muted")}>
          {details}
        </span>
      </span>
    </>
  );
  return (
    <div
      className={cn(
        "relative flex w-56 max-w-full items-center gap-2 rounded-lg border bg-surface p-1.5",
        onRemove ? "pr-8 max-md:pr-11" : "pr-2",
        error ? "border-danger" : "border-border",
      )}
      data-testid="attachment-card"
    >
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-w-0 flex-1 items-center gap-2"
          title={t("files.open", { name })}
        >
          {body}
        </a>
      ) : (
        body
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={t("files.remove", { name })}
          onClick={onRemove}
          className="absolute top-1/2 right-1.5 max-md:right-0 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
        >
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}
