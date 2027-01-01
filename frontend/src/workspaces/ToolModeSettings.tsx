import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ToolMode, ToolRules } from "../api/tools.ts";
import type { Workspace } from "../api/workspaces.ts";
import ToolPermissions from "../components/ToolPermissions.tsx";
import SettingsSection from "./SettingsSection.tsx";
import { useSaveWorkspace } from "./useSaveWorkspace.ts";

/** The tools offered in this workspace (step 60), and how each runs: like everywhere (the
 * administrator's choice), or in its own mode (step 41). Saved at once. */
export default function ToolModeSettings({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation(["workspaces", "admin"]);
  const save = useSaveWorkspace(workspace.id);
  // Shown at once while it is being saved; back to the saved value if the server refuses.
  const pending = save.isPending ? save.variables : {};
  const modes = Object.entries({ ...workspace.tool_modes, ...pending.tool_modes });
  const rules: ToolRules = {
    allowed_tools:
      pending.allowed_tools === undefined ? workspace.allowed_tools : pending.allowed_tools,
    tool_modes: Object.fromEntries(
      modes.filter((entry): entry is [string, ToolMode] => entry[1] !== null),
    ),
  };

  return (
    <SettingsSection
      titleId="workspace-tools"
      title={t("tool_modes.title")}
      description={t("tool_modes.text")}
      icon={<ShieldCheck aria-hidden />}
    >
      <ToolPermissions
        rules={rules}
        inherited={(tool) =>
          t("tool_modes.general", { mode: t(`admin:tools.modes.${tool.mode}`) })
        }
        disabled={save.isPending}
        onAllowed={(names) => save.mutate({ allowed_tools: names })}
        onMode={(name, mode) => save.mutate({ tool_modes: { [name]: mode } })}
      />
    </SettingsSection>
  );
}
