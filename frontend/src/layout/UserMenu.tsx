import {
  Ellipsis,
  Keyboard,
  LogOut,
  Palette,
  Settings,
  Shield,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthContext.ts";
import DropdownMenu from "../components/ui/DropdownMenu.tsx";
import IconButton from "../components/ui/IconButton.tsx";

/** Bottom of the sidebar: who is logged in, and the menu of everything that is not a
 * conversation (settings, administration…). `compact`: only the
 * picture (folded sidebar). */
export default function UserMenu({
  compact = false,
  onShortcuts,
}: {
  compact?: boolean;
  onShortcuts: () => void;
}) {
  const { t } = useTranslation(["layout", "common"]);
  const { user, logout } = useAuth();
  if (!user) return null;

  const admin = user.role === "admin";
  const picture = (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent-strong"
    >
      {user.display_name.slice(0, 1).toUpperCase()}
    </span>
  );
  return (
    <DropdownMenu
      wide={!compact}
      trigger={
        compact ? (
          <IconButton label={`${user.display_name} @${user.username}`} icon={picture} />
        ) : (
          <button
            type="button"
            className="flex min-h-13 w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left hover:bg-surface-hover data-[state=open]:bg-surface-hover"
          >
            {picture}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{user.display_name}</span>{" "}
              <span className="block truncate text-xs text-fg-muted">@{user.username}</span>
            </span>
            <Ellipsis size={18} aria-hidden className="shrink-0 text-fg-muted" />
          </button>
        )
      }
      items={[
        { label: t("nav.settings"), icon: <Settings aria-hidden />, to: "/account" },
        ...(admin ? [{ label: t("nav.admin"), icon: <Shield aria-hidden />, to: "/admin" }] : []),
        ...(admin && import.meta.env.DEV
          ? [{ label: t("nav.design"), icon: <Palette aria-hidden />, to: "/design" }]
          : []),
        { label: t("shortcuts.title"), icon: <Keyboard aria-hidden />, onSelect: onShortcuts },
        "separator",
        {
          label: t("common:actions.logout"),
          icon: <LogOut aria-hidden />,
          onSelect: () => void logout(),
        },
      ]}
    />
  );
}
