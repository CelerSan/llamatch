import { Download, FolderInput, Network, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ConversationSummary } from "../api/conversations.ts";
import DropdownMenu from "../components/ui/DropdownMenu.tsx";
import type { ConversationActions } from "./useConversationActions.ts";

/** The "…" menu of a conversation: the same one in the sidebar and in its header, which adds
 * the tree. */
export default function ConversationMenu({
  conversation,
  actions,
  trigger,
  onRename,
  tree,
}: {
  conversation: ConversationSummary;
  actions: ConversationActions;
  trigger: ReactNode;
  /** Shows the field of the new title. */
  onRename: () => void;
  tree?: { open: boolean; toggle: () => void };
}) {
  const { t } = useTranslation(["layout", "common", "chat"]);
  const { id, pinned } = conversation;
  return (
    <DropdownMenu
      align="end"
      trigger={trigger}
      items={[
        { label: t("common:actions.rename"), icon: <Pencil aria-hidden />, onSelect: onRename },
        pinned
          ? { label: t("conversations.unpin"), icon: <PinOff aria-hidden />, onSelect: () => actions.pin(id, false) }
          : { label: t("conversations.pin"), icon: <Pin aria-hidden />, onSelect: () => actions.pin(id, true) },
        ...(actions.canMove
          ? [
              {
                label: t("conversations.move"),
                icon: <FolderInput aria-hidden />,
                onSelect: () => actions.open("move", conversation),
              },
            ]
          : []),
        ...(tree
          ? [
              {
                label: tree.open ? t("chat:tree.hide") : t("chat:tree.show"),
                icon: <Network aria-hidden />,
                onSelect: tree.toggle,
              },
            ]
          : []),
        {
          label: t("conversations.export"),
          icon: <Download aria-hidden />,
          onSelect: () => actions.open("export", conversation),
        },
        "separator",
        {
          label: t("common:actions.delete"),
          icon: <Trash2 aria-hidden />,
          onSelect: () => actions.open("delete", conversation),
          danger: true,
        },
      ]}
    />
  );
}
