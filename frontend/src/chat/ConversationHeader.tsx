import { useQuery } from "@tanstack/react-query";
import { Ellipsis } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Conversation, conversationKeys, listConversations } from "../api/conversations.ts";
import ConversationDialogs from "../layout/ConversationDialogs.tsx";
import ConversationMenu from "../layout/ConversationMenu.tsx";
import PageHeader from "../layout/PageHeader.tsx";
import RenameField from "../layout/RenameField.tsx";
import { useConversationActions } from "../layout/useConversationActions.ts";
import type { ModelChoice } from "./modelChoice.ts";
import ModelPicker from "./ModelPicker.tsx";

/** Top of a conversation: the model at the left; the title and the "…" menu at the right, in
 * one button (only "…" on a phone). */
export default function ConversationHeader({
  conversation,
  choice,
  tree,
}: {
  /** Undefined until it is loaded. */
  conversation: Conversation | undefined;
  choice: ModelChoice;
  tree: { open: boolean; toggle: () => void };
}) {
  const { t } = useTranslation("layout");
  const actions = useConversationActions();
  const list = useQuery({ queryKey: conversationKeys.list, queryFn: listConversations });
  const [renaming, setRenaming] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  // The list is what pinning updates.
  const pinned = list.data?.find((c) => c.id === conversation?.id)?.pinned ?? conversation?.pinned;
  return (
    <PageHeader>
      <div className="flex min-w-0 shrink items-center">
        <ModelPicker choice={choice} />
      </div>
      <span className="flex-1" />
      <h1 className="sr-only">{conversation?.title ?? t("conversations.one")}</h1>
      {conversation &&
        (renaming ? (
          <div className="w-64 min-w-32 shrink">
            <RenameField
              title={conversation.title}
              onRename={(title) => actions.rename(conversation.id, title)}
              onClose={(byKeyboard) => {
                setRenaming(false);
                if (byKeyboard) requestAnimationFrame(() => menuRef.current?.focus());
              }}
            />
          </div>
        ) : (
          <ConversationMenu
            conversation={{ ...conversation, pinned }}
            actions={actions}
            onRename={() => setRenaming(true)}
            tree={tree}
            trigger={
              <button
                ref={menuRef}
                type="button"
                title={conversation.title}
                className="inline-flex h-10 min-w-0 items-center justify-center gap-2 rounded-md px-2.5 text-sm text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg data-[state=open]:bg-surface-hover data-[state=open]:text-fg max-md:size-11 max-md:shrink-0 max-md:px-0"
              >
                <span className="truncate max-md:sr-only">{conversation.title}</span>
                <span className="sr-only">{t("conversations.actions_suffix")}</span>
                <Ellipsis size={18} aria-hidden className="shrink-0" />
              </button>
            }
          />
        ))}
      <ConversationDialogs actions={actions} />
    </PageHeader>
  );
}
