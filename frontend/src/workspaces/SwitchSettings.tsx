import { ToggleRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Workspace, WorkspaceSwitch } from "../api/workspaces.ts";
import Switch from "../components/ui/Switch.tsx";
import { useMcpAvailable } from "../chat/mcpAvailable.ts";
import SettingsSection from "./SettingsSection.tsx";
import { useSaveWorkspace } from "./useSaveWorkspace.ts";

/** The switches of the « Outils » panel in a new conversation of this workspace. */
export default function SwitchSettings({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation(["workspaces", "chat"]);
  const mcpAvailable = useMcpAvailable();
  const save = useSaveWorkspace(workspace.id);
  // Shown at once while it is being saved; back to the saved value if the server refuses.
  const shown = {
    ...workspace.switches,
    ...(save.isPending ? save.variables.switches : undefined),
  };
  const rows: { name: WorkspaceSwitch; label: string; text: string }[] = [
    { name: "artifacts", label: t("chat:tools.artifacts"), text: t("chat:tools.artifacts_scope") },
    { name: "visuals", label: t("chat:tools.visuals"), text: t("chat:tools.visuals_scope") },
    { name: "cards", label: t("chat:tools.cards"), text: t("chat:tools.cards_scope") },
    { name: "documents", label: t("chat:tools.documents"), text: t("chat:tools.documents_scope") },
    ...(mcpAvailable
      ? [{ name: "mcp" as const, label: t("chat:tools.mcp"), text: t("switches.mcp_scope") }]
      : []),
  ];

  return (
    <SettingsSection
      titleId="workspace-switches"
      title={t("switches.title")}
      description={t("switches.text")}
      icon={<ToggleRight aria-hidden />}
    >
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.name} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">{row.label}</p>
              <p className="text-xs text-fg-muted">{row.text}</p>
            </div>
            <Switch
              label={<span className="sr-only">{row.label}</span>}
              checked={shown[row.name]}
              disabled={save.isPending}
              onCheckedChange={(on) => save.mutate({ switches: { [row.name]: on } })}
              className="shrink-0 gap-0"
            />
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}
