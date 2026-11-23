import { useTranslation } from "react-i18next";
import { useLayoutEffect, useRef } from "react";
import { NavLink, Outlet } from "react-router";
import RequireAdmin from "../../auth/RequireAdmin.tsx";

// Names: admin:tabs.<name>.
const tabs = [
  { to: "/admin/users", name: "users" },
  { to: "/admin/providers", name: "providers" },
  { to: "/admin/models", name: "models" },
  { to: "/admin/tools", name: "tools" },
  { to: "/admin/mcp", name: "mcp" },
  { to: "/admin/settings", name: "settings" },
  { to: "/admin/audio", name: "audio" },
  { to: "/admin/audit", name: "audit" },
];

/** Administration section. Its title and tabs stay at the top, above the page, while it
 * scrolls under them; their height is given to the pages as --admin-header (for their own
 * columns that stay in place, e.g. the list of providers). */
export default function AdminLayout() {
  const { t } = useTranslation("admin");
  const header = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const element = header.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const update = () =>
      main.current?.style.setProperty("--admin-header", `${element.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <RequireAdmin>
      <main ref={main} className="mx-auto max-w-6xl px-4 pb-10 sm:px-6">
        <div
          ref={header}
          data-testid="admin-header"
          className="sticky top-0 z-20 -mx-4 space-y-4 bg-bg px-4 pt-8 sm:-mx-6 sm:px-6"
        >
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <nav
            aria-label={t("title")}
            // Only scrolls sideways (narrow screens), without a visible bar. The baseline is an
            // inset shadow, so the tabs' underline covers it without overflowing by 1 px (which
            // made the browser add a vertical scrollbar).
            className="no-scrollbar flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--ll-border)]"
          >
            {tabs.map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={({ isActive }) =>
                  `shrink-0 border-b-2 px-4 py-2 text-sm whitespace-nowrap ${
                    isActive
                      ? "border-accent font-medium text-fg"
                      : "border-transparent text-fg-muted hover:text-fg"
                  }`
                }
              >
                {t(`tabs.${tab.name}`)}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="pt-6">
          <Outlet />
        </div>
      </main>
    </RequireAdmin>
  );
}
