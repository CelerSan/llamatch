import { ChevronsUpDown, Plus, Settings2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import DropdownMenu from "../components/ui/DropdownMenu.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import NewWorkspaceDialog from "./NewWorkspaceDialog.tsx";
import { homePath, workspaceSettingsPath } from "./paths.ts";
import WorkspaceIcon from "./WorkspaceIcon.tsx";
import { useWorkspaces } from "./workspacesContext.ts";

/** Top of the sidebar: the active workspace, and a menu to change it, open its settings or
 * create another one. `compact`: only its icon (folded sidebar). */
export default function WorkspaceSwitcher({
  compact = false,
  onLeave,
}: {
  compact?: boolean;
  /** Another page was opened (on a phone, the drawer then closes). */
  onLeave?: () => void;
}) {
  const { t } = useTranslation("workspaces");
  const navigate = useNavigate();
  const { workspaces, active } = useWorkspaces();
  const [creating, setCreating] = useState(false);
  if (!active) return null;

  function open(path: string) {
    void navigate(path);
    onLeave?.();
  }

  const label = t("switcher.label", { name: active.name });
  return (
    <>
      <DropdownMenu
        label={t("switcher.menu")}
        wide={!compact}
        trigger={
          compact ? (
            <IconButton label={label} icon={<WorkspaceIcon name={active.icon} size={18} />} />
          ) : (
            <button
              type="button"
              aria-label={label}
              title={active.name}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-md bg-surface px-3 py-2 text-left text-sm font-medium text-fg hover:bg-surface-hover"
            >
              <span className="text-accent-strong">
                <WorkspaceIcon name={active.icon} />
              </span>
              <span className="min-w-0 flex-1 truncate">{active.name}</span>
              <ChevronsUpDown size={14} aria-hidden className="shrink-0 text-fg-muted" />
            </button>
          )
        }
        items={[
          ...workspaces.map((w) => ({
            id: w.id,
            label: w.name,
            icon: <WorkspaceIcon name={w.icon} />,
            checked: w.id === active.id,
            onSelect: () => open(homePath(w.id)),
          })),
          "separator",
          {
            label: t("switcher.settings"),
            icon: <Settings2 aria-hidden />,
            onSelect: () => open(workspaceSettingsPath(active.id)),
          },
          {
            label: t("switcher.new"),
            icon: <Plus aria-hidden />,
            onSelect: () => setCreating(true),
          },
        ]}
      />
      <NewWorkspaceDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(workspace) => {
          setCreating(false);
          open(workspaceSettingsPath(workspace.id));
        }}
      />
    </>
  );
}
