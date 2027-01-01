import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  updateWorkspace,
  type Workspace,
  type WorkspaceChanges,
  WORKSPACES_KEY,
} from "../api/workspaces.ts";
import { useToast } from "../components/ui/toastContext.ts";

/** Saves changes of a workspace; the sidebar and the pages follow at once. */
export function useSaveWorkspace(id: string) {
  const { t } = useTranslation("workspaces");
  const queryClient = useQueryClient();
  const notify = useToast();
  return useMutation({
    mutationFn: (changes: WorkspaceChanges) => updateWorkspace(id, changes),
    onSuccess: (saved) =>
      queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list) =>
        list?.map((w) => (w.id === saved.id ? saved : w)),
      ),
    onError: (error: Error) =>
      notify({ title: t("settings.save_failed"), description: error.message, tone: "error" }),
  });
}
