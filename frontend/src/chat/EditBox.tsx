import { useTranslation } from "react-i18next";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { type Attachment, thumbnailUrl } from "../api/attachments.ts";
import Button from "../components/ui/Button.tsx";
import AttachmentCard from "./AttachmentCard.tsx";

const MAX_HEIGHT = 320;

type EditBoxProps = {
  initial: string;
  /** The files of the message: kept, unless the user takes them off. */
  attachments?: Attachment[];
  onSend: (text: string, attachments: Attachment[]) => void;
  onCancel: () => void;
};

/** In-place editing of a sent message. Sending creates a new branch (the original message and
 * what followed it are kept). Enter sends, Shift + Enter goes to a new line, Escape cancels. */
export default function EditBox({ initial, attachments = [], onSend, onCancel }: EditBoxProps) {
  const { t } = useTranslation(["chat", "common"]);
  const [text, setText] = useState(initial);
  const [files, setFiles] = useState(attachments);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const canSend =
    (text.trim().length > 0 || files.length > 0) &&
    (text !== initial || files.length !== attachments.length);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) onSend(text, files);
    }
  }

  return (
    <form
      className="w-full max-w-[85%] rounded-xl border border-border-strong bg-surface p-2 shadow-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend(text, files);
      }}
    >
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-1 pt-1 pb-2" aria-label={t("composer.files")}>
          {files.map((file) => (
            <li key={file.id}>
              <AttachmentCard
                name={file.filename}
                mimeType={file.mime_type}
                size={file.size}
                preview={thumbnailUrl(file)}
                onRemove={() => {
                  setFiles((list) => list.filter((f) => f.id !== file.id));
                  fieldRef.current?.focus();
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={fieldRef}
        aria-label={t("edit.field")}
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="block w-full resize-none bg-transparent px-2 pt-1.5 text-base text-fg outline-none focus-visible:outline-none"
        style={{ maxHeight: MAX_HEIGHT }}
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel}>
          {t("common:actions.cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={!canSend}>
          {t("common:actions.send")}
        </Button>
      </div>
    </form>
  );
}
