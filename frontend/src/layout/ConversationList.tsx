import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  type ConversationSummary,
  conversationKeys,
  deleteConversation,
  downloadExport,
  type ExportFormat,
  listConversations,
  renameConversation,
} from "../api/conversations.ts";
import { useChatStreams } from "../chat/chatStreamsContext.ts";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import ConversationItem from "./ConversationItem.tsx";
import { groupByDate } from "./dateGroups.ts";

/** The user's conversations, grouped by date (most recent first), renamed or deleted from
 * their "…" menu. */
export default function ConversationList() {
  const { t } = useTranslation(["layout", "common"]);
  const queryClient = useQueryClient();
  const streams = useChatStreams();
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useToast();
  const [toDelete, setToDelete] = useState<ConversationSummary | null>(null);
  const query = useQuery({ queryKey: conversationKeys.list, queryFn: listConversations });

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

  async function exportConversation(conversation: ConversationSummary, format: ExportFormat) {
    try {
      const name = await downloadExport(conversation.id, format);
      notify({ title: t("conversations.exported"), description: name, tone: "success" });
    } catch (error) {
      notify({
        title: t("conversations.export_failed"),
        description: error instanceof Error ? error.message : undefined,
        tone: "error",
      });
    }
  }

  const remove = useMutation({
    mutationFn: (conversation: ConversationSummary) => deleteConversation(conversation.id),
    onSuccess: (_, conversation) => {
      streams.stop(conversation.id);
      queryClient.setQueryData<ConversationSummary[]>(conversationKeys.list, (list) =>
        list?.filter((c) => c.id !== conversation.id),
      );
      queryClient.removeQueries({ queryKey: conversationKeys.detail(conversation.id) });
      setToDelete(null);
      notify({ title: t("conversations.deleted"), tone: "success" });
      if (location.pathname === `/c/${conversation.id}`) navigate("/");
    },
    onError: (error: Error) =>
      notify({ title: t("conversations.delete_failed"), description: error.message, tone: "error" }),
  });

  return (
    <nav
      aria-label={t("conversations.list")}
      className="relative min-h-0 flex-1 overflow-y-auto px-2"
      data-scroll-area
    >
      {query.isPending && (
        <div className="flex justify-center py-4">
          <Spinner size={20} />
        </div>
      )}
      {query.isError && <p className="px-3 py-2 text-sm text-danger">{query.error.message}</p>}
      {query.data?.length === 0 && (
        <p className="px-3 py-2 text-sm text-fg-muted">{t("conversations.none")}</p>
      )}
      {query.data &&
        groupByDate(query.data).map((group) => (
          <section key={group.label} aria-label={group.label} className="pb-2">
            <h2 className="px-3 pt-2 pb-1 text-xs font-medium text-fg-muted">{group.label}</h2>
            <ul className="space-y-0.5">
              {group.conversations.map((conversation) => (
                <li key={conversation.id}>
                  <ConversationItem
                    conversation={conversation}
                    onRename={(title) => rename.mutate({ id: conversation.id, title })}
                    onExport={(format) => void exportConversation(conversation, format)}
                    onDelete={() => setToDelete(conversation)}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      <Dialog
        title={t("conversations.delete_title")}
        description={
          toDelete
            ? t("conversations.delete_text", { title: toDelete.title })
            : undefined
        }
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setToDelete(null)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => toDelete && remove.mutate(toDelete)}
            >
              {t("common:actions.delete")}
            </Button>
          </>
        }
      />
    </nav>
  );
}
