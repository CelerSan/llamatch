import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMatch, useNavigate } from "react-router";
import {
  type ConversationSummary,
  conversationKeys,
  deleteConversation,
  downloadExport,
  type ExportFormat,
  pinConversation,
  renameConversation,
} from "../api/conversations.ts";
import { useChatStreams } from "../chat/chatStreamsContext.ts";
import { forgetDrafts } from "../chat/messageDrafts.ts";
import { useToast } from "../components/ui/toastContext.ts";
import { homePath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";

export type ConversationActions = ReturnType<typeof useConversationActions>;

/** What can be done with a conversation, from the sidebar or from its header. The windows it
 * opens (move, export, delete) are drawn by ConversationDialogs. */
export function useConversationActions() {
  const { t } = useTranslation("layout");
  const queryClient = useQueryClient();
  const streams = useChatStreams();
  const navigate = useNavigate();
  const notify = useToast();
  const { workspaces, active } = useWorkspaces();
  const openHere = useMatch("/w/:workspaceId/c/:conversationId");
  const openShort = useMatch("/c/:conversationId");
  const openId = (openHere ?? openShort)?.params.conversationId;
  const [dialog, setDialog] = useState<{
    kind: "move" | "export" | "delete";
    conversation: ConversationSummary;
  } | null>(null);
  const close = () => setDialog(null);

  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => renameConversation(id, title),
    onSuccess: (saved) => {
      queryClient.setQueryData<ConversationSummary[]>(conversationKeys.list, (list) =>
        list?.map((c) => (c.id === saved.id ? { ...c, title: saved.title } : c)),
      );
      queryClient.setQueryData(conversationKeys.detail(saved.id), saved);
    },
    onError: (error: Error) =>
      notify({ title: t("conversations.rename_failed"), description: error.message, tone: "error" }),
  });

  const pin = useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => pinConversation(id, pinned),
    onSuccess: (saved) => {
      queryClient.setQueryData<ConversationSummary[]>(conversationKeys.list, (list) =>
        list?.map((c) => (c.id === saved.id ? { ...c, pinned: saved.pinned } : c)),
      );
    },
    onError: (error: Error) =>
      notify({ title: t("conversations.pin_failed"), description: error.message, tone: "error" }),
  });

  const remove = useMutation({
    mutationFn: (conversation: ConversationSummary) => deleteConversation(conversation.id),
    onSuccess: (_, conversation) => {
      streams.stop(conversation.id);
      forgetDrafts(conversation.id);
      queryClient.setQueryData<ConversationSummary[]>(conversationKeys.list, (list) =>
        list?.filter((c) => c.id !== conversation.id),
      );
      queryClient.removeQueries({ queryKey: conversationKeys.detail(conversation.id) });
      close();
      notify({ title: t("conversations.deleted"), tone: "success" });
      if (openId === conversation.id) navigate(homePath(active?.id), { replace: true });
    },
    onError: (error: Error) =>
      notify({ title: t("conversations.delete_failed"), description: error.message, tone: "error" }),
  });

  async function exportAs(conversation: ConversationSummary, format: ExportFormat | "html") {
    close();
    try {
      let name: string;
      if (format === "html") {
        // Its pictures may take a few seconds. Loaded only when used.
        notify({ title: t("conversations.export_preparing") });
        const { savePage } = await import("../export/conversationPage.tsx");
        name = await savePage(conversation.id);
      } else name = await downloadExport(conversation.id, format);
      notify({ title: t("conversations.exported"), description: name, tone: "success" });
    } catch (error) {
      notify({
        title: t("conversations.export_failed"),
        description: error instanceof Error ? error.message : undefined,
        tone: "error",
      });
    }
  }

  return {
    rename: (id: string, title: string) => rename.mutate({ id, title }),
    pin: (id: string, pinned: boolean) => pin.mutate({ id, pinned }),
    /** There is another workspace to move a conversation to. */
    canMove: workspaces.length > 1,
    open: (kind: "move" | "export" | "delete", conversation: ConversationSummary) =>
      setDialog({ kind, conversation }),
    dialog,
    close,
    exportAs,
    remove: (conversation: ConversationSummary) => remove.mutate(conversation),
    removing: remove.isPending,
  };
}
