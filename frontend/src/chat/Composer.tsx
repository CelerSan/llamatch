import { useTranslation } from "react-i18next";
import { ArrowUp, Square, TriangleAlert } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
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
import type { Command } from "../api/commands.ts";
import type { DictationStatus } from "../api/stt.ts";
import CommandList from "../commands/CommandList.tsx";
import { cn } from "../components/ui/cn.ts";
import Tooltip from "../components/ui/Tooltip.tsx";
import DictationBar from "../dictation/DictationBar.tsx";
import DictationButton from "../dictation/DictationButton.tsx";
import { useDictation } from "../dictation/useDictation.ts";
import AttachmentCard from "./AttachmentCard.tsx";
import type { ComposerActions } from "./PlusMenu.tsx";
import { loadDraft, saveDraft } from "./messageDrafts.ts";
import { filesWarning, nativeVideoWarning, type VideoModel } from "./fileBudget.ts";

const MAX_HEIGHT = 320; // px; beyond that the text scrolls inside the field
const MAX_FILES = 8; // per message (checked by the server too)
// Text shown while a file is sent (chat:composer.uploading_<kind>); other files: the default.
const UPLOADING = { audio: "uploading_audio", video: "uploading_video", other: undefined };

// While only "/…" is typed: the start of a command's name (step 62).
const CALL = /^\/([a-z0-9-]*)$/i;
const NO_COMMANDS: Command[] = [];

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
  /** Puts back a text that could not be sent, unless another one was started. */
  restore: (text: string) => void;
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
  /** Where the text is kept in this browser while it is not sent (chat/messageDrafts.ts). */
  draftKey?: string;
  /** The user's commands: typing "/" at the start lists them (step 62). */
  commands?: Command[];
  /** The microphone button is shown where the server can transcribe (step 65). */
  dictationStatus?: DictationStatus;
  placeholder?: string;
  disabled?: boolean;
  /** An answer is being written: the send button becomes a Stop button. */
  streaming?: boolean;
  /** The previous answer is not quite over (e.g. its title is being written): sending waits,
   * the text stays in the input. */
  sendBlocked?: boolean;
  onStop?: () => void;
  /** The button « + » and its menu, at the bottom left. */
  menu?: (actions: ComposerActions) => ReactNode;
  /** The reasoning level, at the right. */
  reasoning?: ReactNode;
  /** Files can be added: images, text and code (menu « + », drag and drop, paste). */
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

/** Gives the menu « + » what the input can do. */
function MenuSlot({
  render,
  ...actions
}: ComposerActions & { render: (actions: ComposerActions) => ReactNode }) {
  return render(actions);
}

/** Message input: a rounded card that grows with its text, with optional files. Enter sends,
 * Shift + Enter goes to a new line. */
export default function Composer({
  onSend,
  draftKey,
  commands = NO_COMMANDS,
  dictationStatus,
  placeholder,
  disabled = false,
  streaming = false,
  sendBlocked = false,
  onStop,
  menu,
  reasoning,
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
  const [text, setText] = useState(() => (draftKey ? loadDraft(draftKey) : ""));
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [leftOut, setLeftOut] = useState(0); // files beyond MAX_FILES, the last time some were added
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);
  const listId = useId();
  const [highlighted, setHighlighted] = useState(0);
  // Closed with Escape: stays so until the text no longer starts with "/".
  const [closed, setClosed] = useState(false);
  // Opened from the menu « + » while a message is being written: all of them, until it changes.
  const [browsing, setBrowsing] = useState(false);
  const typedName = CALL.exec(text)?.[1].toLowerCase();
  const offered = browsing
    ? commands
    : closed || typedName === undefined
      ? []
      : commands.filter((c) => c.name.startsWith(typedName));
  const current = Math.min(highlighted, offered.length - 1);
  const ready = drafts.flatMap((d) => (d.attachment ? [d.attachment] : []));
  const uploading = drafts.some((d) => !d.attachment && !d.error);
  const refused = drafts.filter((d) => d.error);
  const hasImages = ready.some((a) => isImageType(a.mime_type));
  const hasVideos = ready.some((a) => a.mime_type.startsWith("video/"));
  const textTokens = ready.reduce((sum, a) => sum + (a.tokens ?? 0), 0);
  const tooLong = filesWarning(textTokens, contextLength);
  const videoTooLong = nativeVideoWarning(
    ready.filter((a) => a.mime_type.startsWith("video/")),
    textTokens,
    model ?? null,
  );
  const available = !disabled && !streaming && !sendBlocked && !uploading && refused.length === 0;
  const canSend = available && (text.trim().length > 0 || ready.length > 0);
  const dictation = useDictation(dictated);

  useEffect(() => {
    if (draftKey) saveDraft(draftKey, text);
  }, [draftKey, text]);

  // Grow with the text, up to MAX_HEIGHT.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  function addFiles(files: File[]) {
    const accepted = files.slice(0, Math.max(0, MAX_FILES - drafts.length));
    setLeftOut(files.length - accepted.length);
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
    restore: (lost: string) => setText((current) => current || lost),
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

  function change(next: string) {
    setText(next);
    setHighlighted(0);
    setBrowsing(false);
    if (!next.startsWith("/")) setClosed(false);
  }

  /** The command goes at the start; the message already written stays (without the command it
   * had). */
  function pick(command: Command) {
    const before = /^\/([a-z0-9-]+)(?=\s|$)/i.exec(text);
    const replaced = before && commands.some((c) => c.name === before[1].toLowerCase());
    const rest = browsing ? text.slice(replaced ? before[0].length : 0).trimStart() : "";
    change(`/${command.name} ${rest}`);
    fieldRef.current?.focus();
  }

  /** The same list as "/", from the menu « + ». */
  function openCommands() {
    setClosed(false);
    if (text.trim()) {
      setHighlighted(0);
      setBrowsing(true);
    } else {
      change("/");
    }
    fieldRef.current?.focus();
  }

  function remove(key: number) {
    setLeftOut(0);
    setDrafts((list) => list.filter((d) => d.key !== key));
  }

  function send(message = text) {
    if (onSend(message, ready) === false) return false;
    change("");
    setDrafts([]);
    setLeftOut(0);
    return true;
  }

  /** Puts the dictated words where the cursor is; sends the message if the user chose so. */
  function dictated(words: string) {
    const field = fieldRef.current;
    const before = text.slice(0, field?.selectionStart ?? text.length);
    const after = text.slice(field?.selectionEnd ?? text.length);
    const start = before + (/\S$/.test(before) ? " " : "") + words;
    const next = start + (/^\S/.test(after) ? " " : "") + after;
    if (dictationStatus?.auto_send && available && send(next)) return;
    change(next);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start.length, start.length);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (offered.length > 0 && !event.nativeEvent.isComposing) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        event.preventDefault();
        setHighlighted((current + step + offered.length) % offered.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        pick(offered[current]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setClosed(true);
        setBrowsing(false);
        return;
      }
    }
    // Enter while composing an accented character (input method) must not send.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) send();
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
        "relative rounded-2xl border border-border bg-surface p-2 shadow-card transition-colors sm:p-2.5",
        "focus-within:border-border-strong focus-within:shadow-pop",
        className,
      )}
      onSubmit={(event) => {
        event.preventDefault();
        // React also brings here the forms of the windows opened from the menu.
        if (event.target === event.currentTarget && canSend) send();
      }}
    >
      {offered.length > 0 && (
        <CommandList
          id={listId}
          commands={offered}
          current={current}
          onHighlight={setHighlighted}
          onPick={pick}
        />
      )}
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
      {refused.length > 0 && (
        <p role="alert" className="px-2 pb-1 text-sm text-danger">
          {refused[0].error} {t("composer.remove_refused", { count: refused.length })}
        </p>
      )}
      {leftOut > 0 && (
        <p role="status" className="px-2 pb-1 text-sm text-warning">
          {t("composer.left_out", { count: leftOut, max: MAX_FILES })}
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
        aria-autocomplete={commands.length > 0 ? "list" : undefined}
        aria-controls={offered.length > 0 ? listId : undefined}
        aria-activedescendant={offered.length > 0 ? `${listId}-${current}` : undefined}
        rows={1}
        value={text}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder ?? t("composer.placeholder")}
        onChange={(event) => change(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => setBrowsing(false)}
        className={cn(
          "block min-h-11 w-full resize-none bg-transparent px-2 pt-1.5 pb-1 text-base text-fg outline-none",
          "placeholder:text-fg-muted focus-visible:outline-none disabled:opacity-60",
        )}
        style={{ maxHeight: MAX_HEIGHT }}
      />
      {dictation.error && (
        <p role="alert" className="px-2 pb-1 text-sm text-danger">
          {dictation.error}
        </p>
      )}
      {dictation.stream && <DictationBar stream={dictation.stream} onCancel={dictation.cancel} />}
      {/* "@container": its buttons shorten with the width of the input, not of the window. */}
      <div className="@container mt-1 flex items-center gap-1">
        {menu && (
          <MenuSlot
            render={menu}
            disabled={disabled}
            onAttach={allowFiles && drafts.length < MAX_FILES ? () => fileRef.current?.click() : undefined}
            onCommand={commands.length > 0 ? openCommands : undefined}
          />
        )}
        {allowFiles && (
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
        )}
        <span className="flex-1" />
        {reasoning}
        {dictationStatus?.enabled && (
          <DictationButton
            state={dictation.state}
            disabled={disabled}
            onStart={dictation.start}
            onStop={dictation.stop}
          />
        )}
        {streaming ? (
          <Tooltip content={t("composer.stop")}>
            <button
              type="button"
              aria-label={t("composer.stop")}
              onClick={onStop}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition-colors hover:bg-accent-hover max-md:size-11"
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
                "inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg max-md:size-11",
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
