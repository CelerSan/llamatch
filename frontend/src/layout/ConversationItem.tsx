import { useTranslation } from "react-i18next";
import { Ellipsis } from "lucide-react";
import { useRef, useState } from "react";
import { NavLink } from "react-router";
import type { ConversationSummary } from "../api/conversations.ts";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";
import ConversationMenu from "./ConversationMenu.tsx";
import RenameField from "./RenameField.tsx";
import type { ConversationActions } from "./useConversationActions.ts";

/** A conversation in the sidebar: a link, renamed in place (double-click or "…" menu), with
 * its "…" menu. */
export default function ConversationItem({
  conversation,
  to,
  actions,
}: {
  conversation: ConversationSummary;
  /** Its address. */
  to: string;
  actions: ConversationActions;
}) {
  const { t } = useTranslation("layout");
  const [renaming, setRenaming] = useState(false);
  const linkRef = useRef<HTMLAnchorElement>(null);

  if (renaming) {
    return (
      <RenameField
        title={conversation.title}
        onRename={(title) => actions.rename(conversation.id, title)}
        onClose={(byKeyboard) => {
          setRenaming(false);
          if (byKeyboard) requestAnimationFrame(() => linkRef.current?.focus());
        }}
      />
    );
  }

  return (
    <div className="group/item relative flex items-center">
      <NavLink
        ref={linkRef}
        to={to}
        title={conversation.title}
        onDoubleClick={(event) => {
          event.preventDefault();
          setRenaming(true);
        }}
        className={({ isActive }) =>
          cn(
            "block min-w-0 flex-1 truncate rounded-md py-2 pr-10 pl-3 text-sm transition-colors max-md:py-3 max-md:pr-12",
            isActive ? "bg-surface-hover font-medium text-fg" : "text-fg hover:bg-surface-hover",
          )
        }
      >
        {conversation.title}
      </NavLink>
      {/* Always shown where nothing can be pointed at: phones, touch screens. */}
      <div className="absolute right-1 opacity-0 group-hover/item:opacity-100 group-focus-within/item:opacity-100 has-data-[state=open]:opacity-100 max-md:right-0 max-md:opacity-100 [@media(hover:none)]:opacity-100">
        <ConversationMenu
          conversation={conversation}
          actions={actions}
          onRename={() => setRenaming(true)}
          trigger={
            <IconButton
              label={t("conversations.actions", { title: conversation.title })}
              icon={<Ellipsis size={16} aria-hidden />}
              size="sm"
              className="max-md:size-11"
            />
          }
        />
      </div>
    </div>
  );
}
