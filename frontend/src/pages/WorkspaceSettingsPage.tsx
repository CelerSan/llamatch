import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router";
import Spinner from "../components/ui/Spinner.tsx";
import DeleteWorkspace from "../workspaces/DeleteWorkspace.tsx";
import DocumentSettings from "../workspaces/DocumentSettings.tsx";
import ExportWorkspace from "../workspaces/ExportWorkspace.tsx";
import GeneralSettings from "../workspaces/GeneralSettings.tsx";
import SwitchSettings from "../workspaces/SwitchSettings.tsx";
import ToolModeSettings from "../workspaces/ToolModeSettings.tsx";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";

/** Settings of a workspace (/w/:workspaceId/settings, step 41): what all its conversations
 * share. An unknown workspace leads home. */
export default function WorkspaceSettingsPage() {
  const { t } = useTranslation("workspaces");
  const { workspaceId } = useParams();
  const { workspaces, isLoading } = useWorkspaces();
  if (isLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner size={32} />
      </div>
    );
  }
  const workspace = workspaces.find((w) => w.id === workspaceId);
  if (!workspace) return <Navigate to="/" replace />;
  return (
    // A fresh page for each workspace: nothing typed for one is kept for another.
    <main key={workspace.id} className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight">{t("settings.title")}</h1>
        <p className="truncate text-fg-muted">{workspace.name}</p>
      </div>
      <GeneralSettings workspace={workspace} />
      <DocumentSettings workspace={workspace} />
      <SwitchSettings workspace={workspace} />
      <ToolModeSettings workspace={workspace} />
      <ExportWorkspace workspace={workspace} />
      <DeleteWorkspace workspace={workspace} />
    </main>
  );
}
