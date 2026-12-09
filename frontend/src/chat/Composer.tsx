import { useTranslation } from "react-i18next";
import { ArrowUp, Plus, Square, TriangleAlert } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type Attachment,
  FILE_ACCEPT,
  isAudioFile,
  isImageType,
  isVideoFile,
  type UploadModel,
  uploadFile,
} from "../api/attachments.ts";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";
import Tooltip from "../components/ui/Tooltip.tsx";
import AttachmentCard from "./AttachmentCard.tsx";
import { filesWarning, nativeVideoWarning, type VideoModel } from "./fileBudget.ts";

const MAX_HEIGHT = 320; // px; beyond that the text scrolls inside the field
const MAX_FILES = 8; // per message (checked by the server too)
// Text shown while a file is sent (chat:composer.uploading_<kind>); other files: the default.
const UPLOADING = { audio: "uploading_audio", video: "uploading_video", other: undefined };

/** A file added to the message: being uploaded, ready, or refused. */
type Draft = {
  key: number;
  name: string;
  mimeType: string;
  size: number;
  preview: string | null;
  attachment: Attachment | null;
  error: string | null;
  /** A recording or a video: the server works on it while it is uploaded. */
  kind: "audio" | "video" | "other";
};

/** Lets the page hand files over (e.g. dropped anywhere in the conversation). */
export type ComposerHandle = {
  addFiles: (files: File[]) => void;
  /** Puts `text` at the start of the message (unless it is there already) and focuses the
   * input (step 38: « Demander une modification » adds "@art_x"). */
  mention: (text: string) => void;
};

type ComposerProps = {
  ref?: Ref<ComposerHandle>;
  /** Called with the text (and the files) when the user sends them. Return false to keep
   * them in the input. */
  onSend: (text: string, attachments: Attachment[]) => boolean | void;
  placeholder?: string;
  disabled?: boolean;
  /** An answer is being written: the send button becomes a Stop button. */
  streaming?: boolean;
  /** The previous answer is not quite over (e.g. its title is being written): sending waits,
   * the text stays in the input. */
  sendBlocked?: boolean;
  onStop?: () => void;
  /** Controls shown at the bottom left (e.g. the model choice). */
  toolbar?: ReactNode;
  /** Shown at the right, just before « Envoyer » (the model picker). */
  trailing?: ReactNode;
  /** Files can be added: images, text and code (paper clip, drag and drop, paste). */
  allowFiles?: boolean;
  /** Shown when images are added (e.g. the model does not read images). */
  imageWarning?: string | null;
  /** Shown when videos are added (e.g. the model sees neither videos nor images). */
  videoWarning?: string | null;
  /** The model's context (tokens): a warning tells when the attached text is too long. */
  contextLength?: number | null;
  /** The chosen model: it decides how recordings are transcribed, and how much a video
   * sent as itself costs it (warning when it may not fit). */
  model?: (NonNullable<UploadModel> & NonNullable<VideoModel>) | null;
  autoFocus?: boolean;
  className?: string;
};

/** Message input: a rounded card that grows with its text, with optional files. Enter sends,
 * Shift + Enter goes to a new line. */
export default function Composer({
  onSend,
  placeholder,
  disabled = false,
  streaming = false,
  sendBlocked = false,
  onStop,
  toolbar,
  trailing,
  allowFiles = false,
  imageWarning = null,
  videoWarning = null,
  contextLength = null,
  model = null,
  autoFocus = false,
  className,
  ref,
}: ComposerProps) {
  const { t } = useTranslation(["chat", "common"]);
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);
  const ready = drafts.flatMap((d) => (d.attachment ? [d.attachment] : []));
  const uploading = drafts.some((d) => !d.attachment && !d.error);
  const hasImages = ready.some((a) => isImageType(a.mime_type));
  const hasVideos = ready.some((a) => a.mime_type.startsWith("video/"));
  const textTokens = ready.reduce((sum, a) => sum + (a.tokens ?? 0), 0);
  const tooLong = filesWarning(textTokens, contextLength);
  const videoTooLong = nativeVideoWarning(
    ready.filter((a) => a.mime_type.startsWith("video/")),
    textTokens,
    model ?? null,
  );
  const canSend =
    !disabled &&
    !streaming &&
    !sendBlocked &&
    !uploading &&
    (text.trim().length > 0 || ready.length > 0);

  // Grow with the text, up to MAX_HEIGHT.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  function addFiles(files: File[]) {
    const accepted = files.slice(0, Math.max(0, MAX_FILES - drafts.length));
    for (const file of accepted) {
      const key = nextKey.current++;
      setDrafts((list) => [
        ...list,
        {
          key,
          name: file.name || "fichier",
          mimeType: file.type,
          size: file.size,
          preview: null,
          attachment: null,
          error: null,
          kind: isVideoFile(file) ? "video" : isAudioFile(file) ? "audio" : "other",
        },
      ]);
      uploadFile(file, model)
        .then(({ attachment, preview }) =>
          setDrafts((list) => list.map((d) => (d.key === key ? { ...d, attachment, preview } : d))),
        )
        .catch((error: Error) =>
          setDrafts((list) =>
            list.map((d) => (d.key === key ? { ...d, error: error.message } : d)),
          ),
        );
    }
  }

  useImperativeHandle(ref, () => ({
    addFiles: (files) => allowFiles && addFiles(files),
    mention: (mention) => {
      const next = text.includes(mention) ? text : `${mention} ${text.trimStart()}`;
      setText(next);
      requestAnimationFrame(() => {
        const field = fieldRef.current;
        if (!field) return;
        field.focus();
        field.setSelectionRange(next.length, next.length);
      });
    },
  }));

  function remove(key: number) {
    setDrafts((list) => list.filter((d) => d.key !== key));
  }

  function send() {
    if (!canSend) return;
    if (onSend(text, ready) !== false) {
      setText("");
      setDrafts([]);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter while composing an accented character (input method) must not send.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (!allowFiles) return;
    const files = [...event.clipboardData.files];
    if (files.length) {
      event.preventDefault();
      addFiles(files);
    }
  }

  return (
    <form
      className={cn(
        "rounded-2xl border border-border bg-surface p-2 shadow-card transition-colors sm:p-2.5",
        "focus-within:border-border-strong focus-within:shadow-pop",
        className,
      )}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {drafts.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-1 pt-1 pb-2" aria-label={t("composer.files")}>
          {drafts.map((draft) => (
            <li key={draft.key}>
              <AttachmentCard
                name={draft.name}
                mimeType={draft.attachment?.mime_type ?? draft.mimeType}
                size={draft.attachment?.size ?? draft.size}
                preview={draft.preview}
                tokens={draft.attachment?.tokens ?? null}
                uploading={!draft.attachment && !draft.error}
                uploadingLabel={UPLOADING[draft.kind] && t(`composer.${UPLOADING[draft.kind]}`)}
                frames={draft.attachment?.frames ?? null}
                error={draft.error}
                onRemove={() => remove(draft.key)}
              />
            </li>
          ))}
        </ul>
      )}
      {drafts.some((d) => d.error) && (
        <p role="alert" className="px-2 pb-1 text-sm text-danger">
          {drafts.find((d) => d.error)?.error}
        </p>
      )}
      {[hasImages ? imageWarning : null, hasVideos ? videoWarning : null, videoTooLong, tooLong]
        .filter(Boolean)
        .map((warning) => (
        <p
          key={warning}
          className="mx-1 mb-2 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning"
        >
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          {warning}
        </p>
      ))}
      <textarea
        ref={fieldRef}
        aria-label={t("composer.field")}
        rows={1}
        value={text}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder ?? t("composer.placeholder")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        className={cn(
          "block min-h-11 w-full resize-none bg-transparent px-2 pt-1.5 pb-1 text-base text-fg outline-none",
          "placeholder:text-fg-muted focus-visible:outline-none disabled:opacity-60",
        )}
        style={{ maxHeight: MAX_HEIGHT }}
      />
      <div className="mt-1 flex items-center gap-1 sm:gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
          {allowFiles && (
            <>
              <IconButton
                label={t("composer.attach")}
                icon={<Plus size={18} aria-hidden />}
                size="sm"
                className="rounded-full! ring-1 ring-border"
                disabled={disabled || drafts.length >= MAX_FILES}
                onClick={() => fileRef.current?.click()}
              />
              <input
                ref={fileRef}
                type="file"
                accept={FILE_ACCEPT}
                multiple
                hidden
                data-testid="file-input"
                onChange={(event) => {
                  addFiles([...(event.target.files ?? [])]);
                  event.target.value = "";
                }}
              />
            </>
          )}
          {allowFiles && toolbar && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />}
          {toolbar}
        </div>
        {trailing && <div className="flex min-w-0 shrink items-center">{trailing}</div>}
        {streaming ? (
          <Tooltip content={t("composer.stop")}>
            <button
              type="button"
              aria-label={t("composer.stop")}
              onClick={onStop}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-fg text-bg transition-opacity hover:opacity-85"
            >
              <Square size={14} aria-hidden fill="currentColor" />
            </button>
          </Tooltip>
        ) : (
          <Tooltip content={t("composer.send_hint")}>
            <button
              type="submit"
              aria-label={t("common:actions.send")}
              disabled={!canSend}
              className={cn(
                "inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg",
                "transition-colors hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-40",
              )}
            >
              <ArrowUp size={18} aria-hidden />
            </button>
          </Tooltip>
        )}
      </div>
    </form>
  );
}
