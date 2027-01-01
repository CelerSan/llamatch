import { useTranslation } from "react-i18next";
import { useLayoutEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import RequireAdmin from "../../auth/RequireAdmin.tsx";
import { ADMIN_SECTIONS, isIn } from "./sections.ts";

/** One section of the administration. Its title and tabs stay at the top, above the page, while
 * it scrolls under them; their height is given to the pages as --admin-header (for their own
 * columns that stay in place, e.g. the list of providers). */
export default function AdminLayout() {
  const { t } = useTranslation("admin");
  const header = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const section = ADMIN_SECTIONS.find((s) => isIn(s, pathname)) ?? ADMIN_SECTIONS[0];
  const title = t(`sections.${section.name}`);

  useLayoutEffect(() => {
    const element = header.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const update = () =>
      page.current?.style.setProperty("--admin-header", `${element.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <RequireAdmin>
      <div ref={page}>
        <div
          ref={header}
          data-testid="admin-header"
          className="sticky top-0 z-20 space-y-3 bg-bg pt-4 xl:pt-8"
        >
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <nav
            aria-label={title}
            // Only scrolls sideways (narrow screens), without a visible bar. The baseline is an
            // inset shadow, so the tabs' underline covers it without overflowing by 1 px (which
            // made the browser add a vertical scrollbar).
            className="no-scrollbar flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--ll-border)]"
          >
            {section.pages.map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={({ isActive }) =>
                  `flex min-h-10 shrink-0 items-center border-b-2 px-4 py-2 max-md:min-h-11 text-sm whitespace-nowrap ${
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
      </div>
    </RequireAdmin>
  );
}
