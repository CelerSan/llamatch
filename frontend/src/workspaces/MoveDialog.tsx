import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  type ConversationSummary,
  conversationKeys,
  moveConversation,
} from "../api/conversations.ts";
import type { Workspace } from "../api/workspaces.ts";
import Dialog from "../components/ui/Dialog.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { useWorkspaces } from "./workspacesContext.ts";
import WorkspaceIcon from "./WorkspaceIcon.tsx";

/** « Déplacer vers… »: the user's other workspaces; a click moves the conversation. If it is
 * open, its page follows it to its new address. */
export default function MoveDialog({
  conversation,
  onClose,
}: {
  /** null: closed. */
  conversation: ConversationSummary | null;
  onClose: () => void;
}) {
  const { t } = useTranslation("workspaces");
  const queryClient = useQueryClient();
  const notify = useToast();
  const { workspaces, active } = useWorkspaces();
  const move = useMutation({
    mutationFn: ({ id, target }: { id: string; target: Workspace }) =>
      moveConversation(id, target.id),
    onSuccess: (saved, { target }) => {
      queryClient.setQueryData<ConversationSummary[]>(conversationKeys.list, (list) =>
        list?.map((c) => (c.id === saved.id ? { ...c, workspace_id: target.id } : c)),
      );
      queryClient.setQueryData(conversationKeys.detail(saved.id), saved);
      notify({ title: t("move.done", { name: target.name }), tone: "success" });
      onClose();
    },
    onError: (error: Error) =>
      notify({ title: t("move.failed"), description: error.message, tone: "error" }),
  });
  const current = conversation?.workspace_id ?? active?.id;

  return (
    <Dialog
      title={t("move.title")}
      description={conversation ? t("move.text", { title: conversation.title }) : undefined}
      open={conversation !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <ul className="max-h-80 space-y-0.5 overflow-y-auto">
        {workspaces
          .filter((w) => w.id !== current)
          .map((w) => (
            <li key={w.id}>
              <button
                type="button"
                disabled={move.isPending}
                onClick={() => conversation && move.mutate({ id: conversation.id, target: w })}
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-fg hover:bg-surface-hover disabled:opacity-50"
              >
                <WorkspaceIcon name={w.icon} />
                <span className="truncate">{w.name}</span>
              </button>
            </li>
          ))}
      </ul>
    </Dialog>
  );
}
