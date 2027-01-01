import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import {
  type ConversationSummary,
  conversationKeys,
  listConversations,
} from "../api/conversations.ts";
import { documentsKey, listDocuments } from "../api/documents.ts";
import { listPersonas, PERSONAS_KEY } from "../api/personas.ts";
import { deleteWorkspace, type Workspace, WORKSPACES_KEY } from "../api/workspaces.ts";
import { useChatStreams } from "../chat/chatStreamsContext.ts";
import { forgetDrafts } from "../chat/messageDrafts.ts";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import TextField from "../components/ui/TextField.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { ExportButton } from "./ExportWorkspace.tsx";
import SettingsSection from "./SettingsSection.tsx";
import { useWorkspaces } from "./workspacesContext.ts";

/** Deletes the workspace and all it holds, after a confirmation that counts it. When it is not
 * empty, its name must be typed. */
export default function DeleteWorkspace({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation(["workspaces", "common"]);
  const [asking, setAsking] = useState(false);
  const { workspaces } = useWorkspaces();
  const queryClient = useQueryClient();
  const streams = useChatStreams();
  const navigate = useNavigate();
  const notify = useToast();
  const conversations = useQuery({ queryKey: conversationKeys.list, queryFn: listConversations });
  const inside = (conversations.data ?? []).filter((c) => c.workspace_id === workspace.id);
  const documents = useQuery({
    queryKey: documentsKey(workspace.id),
    queryFn: () => listDocuments(workspace.id),
    enabled: asking,
  });
  const personas = useQuery({ queryKey: PERSONAS_KEY, queryFn: listPersonas, enabled: asking });
  const last = workspaces.length < 2;
  const loaded = conversations.isSuccess && documents.isSuccess && personas.isSuccess;
  const failed = conversations.isError || documents.isError || personas.isError;
  const counts = {
    conversations: inside.length,
    documents: documents.data?.length ?? 0,
    personas: personas.data?.filter((p) => p.workspace_id === workspace.id).length ?? 0,
  };
  const found = (["conversations", "documents", "personas"] as const).filter((kind) => counts[kind] > 0);
  const empty = loaded && found.length === 0;
  const [typed, setTyped] = useState("");
  const confirmed = empty || ((loaded || failed) && typed.trim() === workspace.name.trim());

  const remove = useMutation({
    mutationFn: () => deleteWorkspace(workspace.id),
    onSuccess: () => {
      for (const { id } of inside) {
        streams.stop(id);
        forgetDrafts(id);
        queryClient.removeQueries({ queryKey: conversationKeys.detail(id) });
      }
      forgetDrafts(`new.${workspace.id}`);
      void queryClient.invalidateQueries({ queryKey: PERSONAS_KEY });
      queryClient.setQueryData<ConversationSummary[]>(conversationKeys.list, (list) =>
        list?.filter((c) => c.workspace_id !== workspace.id),
      );
      queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list) =>
        list?.filter((w) => w.id !== workspace.id),
      );
      notify({ title: t("delete.done"), tone: "success" });
      void navigate("/", { replace: true });
    },
    onError: (error: Error) =>
      notify({ title: t("delete.failed"), description: error.message, tone: "error" }),
  });

  return (
    <SettingsSection
      titleId="workspace-delete"
      title={t("delete.section")}
      description={last ? t("delete.last") : t("delete.text")}
      icon={<Trash2 aria-hidden />}
    >
      <Button variant="danger" disabled={last} onClick={() => setAsking(true)}>
        {t("delete.button")}
      </Button>
      <Dialog
        title={t("delete.title", { name: workspace.name })}
        description={
          empty
            ? t("delete.confirm_empty")
            : loaded
              ? t("delete.confirm")
              : failed
                ? t("delete.confirm_unknown")
                : t("common:loading")
        }
        open={asking}
        onOpenChange={(open) => {
          setAsking(open);
          setTyped("");
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="danger"
              disabled={!confirmed}
              loading={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {t("common:actions.delete")}
            </Button>
          </>
        }
      >
        {(loaded || failed) && !empty && (
          <div className="space-y-4">
            {loaded && (
              <ul className="list-disc space-y-1 pl-5">
                {/* Names: workspaces:delete.counts.<conversations|documents|personas>. */}
                {found.map((kind) => (
                  <li key={kind}>{t(`delete.counts.${kind}`, { count: counts[kind] })}</li>
                ))}
              </ul>
            )}
            <ExportButton workspace={workspace} label={t("delete.export_first")} />
            <TextField
              label={t("delete.type_name", { name: workspace.name })}
              value={typed}
              autoComplete="off"
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
        )}
      </Dialog>
    </SettingsSection>
  );
}
