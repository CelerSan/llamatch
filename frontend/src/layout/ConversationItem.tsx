import { useTranslation } from "react-i18next";
import { Download, Ellipsis, FileText, Pencil, Trash2 } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { NavLink } from "react-router";
import type { ConversationSummary, ExportFormat } from "../api/conversations.ts";
import { cn } from "../components/ui/cn.ts";
import DropdownMenu from "../components/ui/DropdownMenu.tsx";
import IconButton from "../components/ui/IconButton.tsx";

type ConversationItemProps = {
  conversation: ConversationSummary;
  onRename: (title: string) => void;
  onExport: (format: ExportFormat) => void;
  onDelete: () => void;
};

/** A conversation in the sidebar: a link, renamed in place (double-click or "…" menu), with
 * a "…" menu to rename, export (JSON or Markdown) or delete it. */
export default function ConversationItem({
  conversation,
  onRename,
  onExport,
  onDelete,
}: ConversationItemProps) {
  const { t } = useTranslation(["layout", "common"]);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(conversation.title);

  function startRenaming() {
    setDraft(conversation.title);
    setRenaming(true);
  }

  function finish(save: boolean) {
    setRenaming(false);
    const title = draft.trim();
    if (save && title && title !== conversation.title) onRename(title);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  }

  if (renaming) {
    return (
      <input
        aria-label={t("conversations.new_title")}
        autoFocus
        value={draft}
        maxLength={200}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => finish(true)}
        onFocus={(event) => event.target.select()}
        className="w-full rounded-md border border-accent bg-surface px-3 py-1.5 text-sm text-fg outline-none"
      />
    );
  }

  return (
    <div className="group/item relative flex items-center">
      <NavLink
        to={`/c/${conversation.id}`}
        title={conversation.title}
        onDoubleClick={(event) => {
          event.preventDefault();
          startRenaming();
        }}
        className={({ isActive }) =>
          cn(
            "block min-w-0 flex-1 truncate rounded-md py-1.5 pr-9 pl-3 text-sm transition-colors",
            isActive ? "bg-surface-hover font-medium text-fg" : "text-fg hover:bg-surface-hover",
          )
        }
      >
        {conversation.title}
      </NavLink>
      <div className="absolute right-1 opacity-0 group-hover/item:opacity-100 group-focus-within/item:opacity-100 has-[[data-state=open]]:opacity-100">
        <DropdownMenu
          label={t("conversations.actions", { title: conversation.title })}
          align="end"
          trigger={
            <IconButton
              label={t("conversations.actions", { title: conversation.title })}
              icon={<Ellipsis size={16} aria-hidden />}
              size="sm"
              className="size-7"
            />
          }
          items={[
            { label: t("common:actions.rename"), icon: <Pencil aria-hidden />, onSelect: startRenaming },
            "separator",
            { label: t("conversations.export_json"), icon: <Download aria-hidden />, onSelect: () => onExport("json") },
            { label: t("conversations.export_markdown"), icon: <FileText aria-hidden />, onSelect: () => onExport("md") },
            "separator",
            { label: t("common:actions.delete"), icon: <Trash2 aria-hidden />, onSelect: onDelete, danger: true },
          ]}
        />
      </div>
    </div>
  );
}
