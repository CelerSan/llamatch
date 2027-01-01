import { DEFAULT_ICON, WORKSPACE_ICONS, type WorkspaceIconName } from "./icons.ts";

/** The icon of a workspace; a folder for a name this version does not know. */
export default function WorkspaceIcon({ name, size = 16 }: { name: string; size?: number }) {
  const Icon = Object.hasOwn(WORKSPACE_ICONS, name)
    ? WORKSPACE_ICONS[name as WorkspaceIconName]
    : WORKSPACE_ICONS[DEFAULT_ICON];
  return <Icon size={size} aria-hidden className="shrink-0" />;
}
