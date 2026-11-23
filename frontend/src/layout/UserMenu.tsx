import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../auth/AuthContext.ts";

export default function UserMenu() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user) return null;

  return (
    <div className="relative">
      {open && (
        <div
          role="menu"
          className="absolute bottom-full left-0 mb-2 w-full overflow-hidden rounded-xl bg-surface py-1 text-sm shadow-pop ring-1 ring-border"
        >
          <Link
            role="menuitem"
            to="/account"
            onClick={() => setOpen(false)}
            className="block px-4 py-2 hover:bg-surface-hover"
          >
            {t("layout:nav.account")}
          </Link>
          <button
            role="menuitem"
            type="button"
            onClick={() => {
              setOpen(false);
              void logout();
            }}
            className="block w-full px-4 py-2 text-left hover:bg-surface-hover"
          >
            {t("actions.logout")}
          </button>
        </div>
      )}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-surface-hover"
      >
        <span
          aria-hidden="true"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-fg"
        >
          {user.display_name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{user.display_name}</span>
          <span className="block truncate text-xs text-fg-muted">@{user.username}</span>
        </span>
      </button>
    </div>
  );
}
