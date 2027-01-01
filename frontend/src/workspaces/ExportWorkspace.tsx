import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { downloadWorkspace } from "../api/imports.ts";
import type { Workspace } from "../api/workspaces.ts";
import Button from "../components/ui/Button.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import SettingsSection from "./SettingsSection.tsx";

/** The button that saves the workspace in a ZIP file. */
export function ExportButton({ workspace, label }: { workspace: Workspace; label: string }) {
  const { t } = useTranslation("workspaces");
  const notify = useToast();
  const download = useMutation({
    mutationFn: () => downloadWorkspace(workspace.id),
    onSuccess: (name) => notify({ title: t("export.done"), description: name, tone: "success" }),
    onError: (error: Error) =>
      notify({ title: t("export.failed"), description: error.message, tone: "error" }),
  });
  return (
    <Button variant="secondary" loading={download.isPending} onClick={() => download.mutate()}>
      {label}
    </Button>
  );
}

/** Saves the whole workspace in a ZIP file, which the « Importer » page reads (step 66). */
export default function ExportWorkspace({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation("workspaces");
  return (
    <SettingsSection
      titleId="workspace-export"
      title={t("export.title")}
      description={t("export.text")}
      icon={<Download aria-hidden />}
    >
      <ExportButton workspace={workspace} label={t("export.button")} />
    </SettingsSection>
  );
}
