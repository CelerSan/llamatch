import {
  CircleUser,
  Cpu,
  Drama,
  Import,
  Server,
  SquareSlash,
  Users,
  Wrench,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext.ts";
import { cn } from "../components/ui/cn.ts";
import { ADMIN_SECTIONS, type AdminSection, isIn } from "./admin/sections.ts";

const ADMIN_ICONS: Record<AdminSection["name"], ReactNode> = {
  users: <Users aria-hidden />,
  models: <Cpu aria-hidden />,
  tools: <Wrench aria-hidden />,
  system: <Server aria-hidden />,
};

type SettingsLink = { to: string; label: string; icon: ReactNode; current?: "page" | "true" };

/** « Paramètres »: the pages of the account and, for administrators, the sections of the
 * administration. Their list is on the left of a wide window; else it is a row above the
 * page, which scrolls sideways. */
export default function SettingsLayout() {
  const { t } = useTranslation(["layout", "admin"]);
  const { user } = useAuth();
  const { pathname } = useLocation();
  const nav = useRef<HTMLElement>(null);

  // In the row, the open page may be out of sight.
  useEffect(() => {
    nav.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [pathname]);

  const groups: { name: string; links: SettingsLink[] }[] = [
    {
      name: t("settings.for_you"),
      links: [
        { to: "/account", label: t("nav.account"), icon: <CircleUser aria-hidden /> },
        { to: "/settings/personas", label: t("nav.personas"), icon: <Drama aria-hidden /> },
        { to: "/settings/commands", label: t("nav.commands"), icon: <SquareSlash aria-hidden /> },
        { to: "/import", label: t("nav.import"), icon: <Import aria-hidden /> },
      ].map((link) => ({ ...link, current: pathname === link.to ? "page" : undefined })),
    },
  ];
  if (user?.role === "admin") {
    groups.push({
      name: t("nav.admin"),
      links: ADMIN_SECTIONS.map((section) => ({
        to: section.pages[0].to,
        label: t(`admin:sections.${section.name}`),
        icon: ADMIN_ICONS[section.name],
        // The page itself is one of its tabs.
        current: isIn(section, pathname) ? "true" : undefined,
      })),
    });
  }

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 xl:flex xl:items-start xl:gap-8">
      <nav
        ref={nav}
        aria-label={t("nav.settings")}
        className="no-scrollbar relative flex gap-3 overflow-x-auto overflow-y-hidden pt-4 xl:sticky xl:top-0 xl:w-52 xl:shrink-0 xl:flex-col xl:gap-4 xl:overflow-visible xl:py-8"
      >
        <p className="hidden px-3 text-xl font-semibold tracking-tight xl:block">{t("nav.settings")}</p>
        {groups.map((group) => (
          <div key={group.name} role="group" aria-label={group.name} className="shrink-0">
            <p aria-hidden className="hidden px-3 pb-1 text-xs text-fg-muted xl:block">
              {group.name}
            </p>
            <ul className="flex gap-0.5 xl:flex-col">
              {group.links.map((link) => (
                <li key={link.to}>
                  <Link
                    to={link.to}
                    aria-current={link.current}
                    className={cn(
                      "flex min-h-10 items-center gap-2.5 rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition-colors max-md:min-h-11",
                      link.current ? "bg-surface-hover font-medium text-fg" : "text-fg hover:bg-surface-hover",
                    )}
                  >
                    <span className="text-fg-muted [&_svg]:size-4">{link.icon}</span>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <main className="min-w-0 flex-1 pb-10">
        <Outlet />
      </main>
    </div>
  );
}
