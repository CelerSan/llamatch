import { type KeyboardEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/** The title of a conversation being changed: Enter (or leaving the field) saves, Escape
 * cancels. */
export default function RenameField({
  title,
  onRename,
  onClose,
}: {
  title: string;
  /** Only called with a new, non-empty title. */
  onRename: (title: string) => void;
  /** `byKeyboard`: the focus is to be put somewhere else. */
  onClose: (byKeyboard: boolean) => void;
}) {
  const { t } = useTranslation("layout");
  const [draft, setDraft] = useState(title);
  const closed = useRef(false); // leaving the field also happens when it goes away

  function finish(save: boolean, byKeyboard: boolean) {
    if (closed.current) return;
    closed.current = true;
    const next = draft.trim();
    if (save && next && next !== title) onRename(next);
    onClose(byKeyboard);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    finish(event.key === "Enter", true);
  }

  return (
    <input
      aria-label={t("conversations.new_title")}
      autoFocus
      value={draft}
      maxLength={200}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(true, false)}
      onFocus={(event) => event.target.select()}
      className="w-full rounded-md border border-accent bg-surface px-3 py-1.5 text-sm text-fg outline-none"
    />
  );
}
