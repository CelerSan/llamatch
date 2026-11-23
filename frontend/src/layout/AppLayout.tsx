import { useTranslation } from "react-i18next";
import {
  CircleUser,
  Menu,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Shield,
  SquarePen,
  X,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext.ts";
import Logo from "../components/Logo.tsx";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";
import ConversationList from "./ConversationList.tsx";
import SearchDialog from "./SearchDialog.tsx";
import { handleShortcut } from "./shortcuts.ts";
import ShortcutsDialog from "./ShortcutsDialog.tsx";
import { loadSidebarCollapsed, saveSidebarCollapsed } from "./sidebarState.ts";
import { MOBILE, useMediaQuery } from "./useMediaQuery.ts";
import UserMenu from "./UserMenu.tsx";

function SidebarLink({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          "flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm transition-colors",
          isActive ? "bg-surface-hover font-medium text-fg" : "text-fg hover:bg-surface-hover",
        )
      }
    >
      <span className="text-fg-muted [&_svg]:size-4">{icon}</span>
      {children}
    </NavLink>
  );
}

/** What the sidebar holds: logo, new conversation, search, conversations, settings, account.
 * `corner` is the button at the top right (fold the sidebar, or close the drawer). */
function SidebarContent({ corner, onSearch }: { corner: ReactNode; onSearch: () => void }) {
  const { t } = useTranslation("layout");
  const { user } = useAuth();
  return (
    <>
      <div className="flex h-14 shrink-0 items-center justify-between px-3">
        <Link to="/" className="rounded-md px-1 py-1" aria-label={t("nav.home")}>
          <Logo size={24} />
        </Link>
        {corner}
      </div>
      <div className="space-y-0.5 px-2 pb-2">
        <Link
          to="/"
          className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-fg hover:bg-surface-hover"
        >
          <span className="inline-flex size-6 items-center justify-center rounded-full bg-accent text-accent-fg">
            <SquarePen size={14} aria-hidden />
          </span>
          {t("nav.new_conversation")}
        </Link>
        <button
          type="button"
          onClick={onSearch}
          className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-fg hover:bg-surface-hover"
        >
          <Search size={16} aria-hidden className="text-fg-muted" />
          {t("nav.search")}
          <kbd className="ml-auto rounded border border-border px-1 font-sans text-xs text-fg-muted">
            Ctrl K
          </kbd>
        </button>
      </div>
      <ConversationList />
      <div className="shrink-0 space-y-0.5 border-t border-border p-2">
        <SidebarLink to="/account" icon={<CircleUser aria-hidden />}>
          {t("nav.account")}
        </SidebarLink>
        {user?.role === "admin" && (
          <>
            <SidebarLink to="/admin" icon={<Shield aria-hidden />}>
              {t("nav.admin")}
            </SidebarLink>
            {import.meta.env.DEV && (
              <SidebarLink to="/design" icon={<Palette aria-hidden />}>
                {t("nav.design")}
              </SidebarLink>
            )}
          </>
        )}
        <UserMenu />
      </div>
    </>
  );
}

/**
 * Main layout. On a computer: a foldable sidebar on the left, the page on the right. On a
 * phone (narrow screen): a bar at the top whose menu button opens the sidebar as a drawer.
 * Global shortcuts: Ctrl + Shift + O (new conversation), Ctrl + K (search), Ctrl + / (help).
 */
export default function AppLayout() {
  const { t } = useTranslation("layout");
  const mobile = useMediaQuery(MOBILE);
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(loadSidebarCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const toggle = () => {
    setCollapsed((value) => {
      saveSidebarCollapsed(!value);
      return !value;
    });
  };
  const openSearch = () => {
    setDrawerOpen(false);
    setSearchOpen(true);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      handleShortcut(event, {
        newConversation: () => navigate("/"),
        search: () => {
          setDrawerOpen(false);
          setSearchOpen(true);
        },
        help: () => setHelpOpen(true),
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  const dialogs = (
    <>
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </>
  );

  if (mobile) {
    return (
      <div
        className="relative flex h-dvh flex-col overflow-hidden bg-bg text-fg"
        data-testid="app-frame"
      >
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-surface-muted px-2">
          <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
            <DialogPrimitive.Trigger asChild>
              <IconButton label={t("nav.open_menu")} icon={<Menu size={20} aria-hidden />} />
            </DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-overlay" />
              <DialogPrimitive.Content
                aria-describedby={undefined}
                // Choosing a page (any link of the drawer) closes it.
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("a")) setDrawerOpen(false);
                }}
                className="fixed inset-y-0 left-0 z-50 flex w-[min(18rem,85vw)] flex-col bg-surface-muted text-fg shadow-pop"
              >
                <DialogPrimitive.Title className="sr-only">{t("nav.menu")}</DialogPrimitive.Title>
                <SidebarContent
                  onSearch={openSearch}
                  corner={
                    <DialogPrimitive.Close asChild>
                      <IconButton label={t("nav.close_menu")} icon={<X size={18} aria-hidden />} size="sm" />
                    </DialogPrimitive.Close>
                  }
                />
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
          <Link to="/" className="rounded-md px-1 py-1" aria-label={t("nav.home")}>
            <Logo size={22} />
          </Link>
          <Link
            to="/"
            aria-label={t("nav.new_conversation")}
            className="ml-auto inline-flex size-10 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <SquarePen size={18} aria-hidden />
          </Link>
        </header>
        <div className="relative min-h-0 flex-1 overflow-y-auto" data-scroll-area>
          <Outlet />
        </div>
        {dialogs}
      </div>
    );
  }

  return (
    // The window never scrolls: only the areas inside do. Each scrolling area is a positioning
    // context ("relative"), otherwise absolutely positioned pieces inside it (screen-reader
    // texts, formulas…) are placed against the page and make it taller than the screen.
    <div className="relative flex h-dvh overflow-hidden bg-bg text-fg" data-testid="app-frame">
      {collapsed ? (
        <aside
          aria-label={t("nav.sidebar")}
          className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-border bg-surface-muted py-3"
        >
          <IconButton
            label={t("nav.open_sidebar")}
            icon={<PanelLeftOpen size={18} aria-hidden />}
            onClick={toggle}
          />
          <Link
            to="/"
            aria-label={t("nav.new_conversation")}
            className="inline-flex size-10 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <SquarePen size={18} aria-hidden />
          </Link>
          <IconButton label={t("nav.search")} icon={<Search size={18} aria-hidden />} onClick={openSearch} />
        </aside>
      ) : (
        <aside
          aria-label={t("nav.sidebar")}
          className="flex w-68 shrink-0 flex-col border-r border-border bg-surface-muted"
        >
          <SidebarContent
            onSearch={openSearch}
            corner={
              <IconButton
                label={t("nav.collapse_sidebar")}
                icon={<PanelLeftClose size={18} aria-hidden />}
                onClick={toggle}
                size="sm"
              />
            }
          />
        </aside>
      )}
      <div className="relative min-w-0 flex-1 overflow-y-auto" data-scroll-area>
        <Outlet />
      </div>
      {dialogs}
    </div>
  );
}
