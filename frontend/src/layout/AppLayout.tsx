import { useTranslation } from "react-i18next";
import {
  Files,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SquarePen,
  X,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { documentsPath, homePath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";
import WorkspaceSwitcher from "../workspaces/WorkspaceSwitcher.tsx";
import Logo from "../components/Logo.tsx";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";
import ConversationList from "./ConversationList.tsx";
import { HeaderSlotContext } from "./headerSlot.ts";
import SearchDialog from "./SearchDialog.tsx";
import { handleShortcut } from "./shortcuts.ts";
import ServerDownBanner from "./ServerDownBanner.tsx";
import ShortcutsDialog from "./ShortcutsDialog.tsx";
import { loadSidebarCollapsed, saveSidebarCollapsed } from "./sidebarState.ts";
import { SIDEBAR_WIDTH, SidebarRoomContext } from "./sidebarRoom.ts";
import { MOBILE, useMediaQuery } from "./useMediaQuery.ts";
import UserMenu from "./UserMenu.tsx";

/** One line at the top of the sidebar: 40 px high, 44 px on a phone. */
const sidebarRow =
  "flex min-h-10 w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-sm transition-colors max-md:min-h-11";

function SidebarLink({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          sidebarRow,
          isActive ? "bg-surface-hover font-medium text-fg" : "text-fg hover:bg-surface-hover",
        )
      }
    >
      <span className="text-fg-muted [&_svg]:size-4">{icon}</span>
      {children}
    </NavLink>
  );
}

/** What the sidebar holds: logo, workspace, new conversation, search, conversations, account.
 * `corner` is the button at the top right (fold the sidebar, or close the drawer). */
function SidebarContent({
  corner,
  onSearch,
  onShortcuts,
  onLeave,
}: {
  corner: ReactNode;
  onSearch: () => void;
  onShortcuts: () => void;
  /** A workspace or its settings were chosen (on a phone, the drawer then closes). */
  onLeave?: () => void;
}) {
  const { t } = useTranslation("layout");
  const { active } = useWorkspaces();
  const home = homePath(active?.id);
  return (
    <>
      <div className="flex h-14 shrink-0 items-center justify-between px-3">
        <Link to={home} className="flex items-center rounded-md px-1 py-1 max-md:min-h-11" aria-label={t("nav.home")}>
          <Logo size={24} />
        </Link>
        {corner}
      </div>
      <div className="px-2 pb-2">
        <WorkspaceSwitcher onLeave={onLeave} />
      </div>
      <div className="space-y-0.5 px-2 pb-2">
        <Link
          to={home}
          className={cn(sidebarRow, "font-semibold text-fg hover:bg-surface-hover")}
        >
          <SquarePen size={16} aria-hidden className="text-accent" />
          {t("nav.new_conversation")}
        </Link>
        <button
          type="button"
          onClick={onSearch}
          className={cn(sidebarRow, "text-fg hover:bg-surface-hover")}
        >
          <Search size={16} aria-hidden className="text-fg-muted" />
          {t("nav.search")}
          <kbd className="ml-auto rounded border border-border px-1 font-sans text-xs text-fg-muted max-md:hidden">
            Ctrl K
          </kbd>
        </button>
        {active && (
          <SidebarLink to={documentsPath(active.id)} icon={<Files aria-hidden />}>
            {t("nav.documents")}
          </SidebarLink>
        )}
      </div>
      <ConversationList />
      <div className="shrink-0 p-2">
        <UserMenu onShortcuts={onShortcuts} />
      </div>
    </>
  );
}

/**
 * Main layout. On a computer: a foldable sidebar on the left, the page on the right. On a
 * phone (narrow screen): a bar at the top whose menu button opens the sidebar as a drawer;
 * a conversation puts its own header in this bar, in place of the logo.
 * Global shortcuts: Ctrl + Shift + O (new conversation), Ctrl + K (search), Ctrl + / (help).
 */
export default function AppLayout() {
  const { t } = useTranslation("layout");
  const mobile = useMediaQuery(MOBILE);
  const navigate = useNavigate();
  const home = homePath(useWorkspaces().active?.id);
  const [collapsed, setCollapsed] = useState(loadSidebarCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null); // of a phone
  // The drawer closes for a window to open: this window gets the focus, not the menu button.
  const windowNext = useRef(false);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);

  // Folded for the page to have room (an open artifact), unless the user opens it again.
  const [pageNeeds, setPageNeeds] = useState(0);
  const tooNarrow = useMediaQuery(`(max-width: ${SIDEBAR_WIDTH + pageNeeds - 1}px)`) && pageNeeds > 0;
  const [keptOpen, setKeptOpen] = useState(false);
  if (keptOpen && !tooNarrow) setKeptOpen(false);
  const folded = collapsed || (tooNarrow && !keptOpen);

  const toggle = () => {
    setKeptOpen(folded);
    // Folding again what the page had folded is not a choice to remember.
    if (collapsed || !tooNarrow) {
      setCollapsed(!folded);
      saveSidebarCollapsed(!folded);
    }
  };
  const openSearch = () => {
    windowNext.current = true;
    setDrawerOpen(false);
    setSearchOpen(true);
  };
  const openHelp = () => {
    windowNext.current = true;
    setDrawerOpen(false);
    setHelpOpen(true);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      handleShortcut(event, {
        newConversation: () => navigate(home),
        search: () => {
          windowNext.current = true;
          setDrawerOpen(false);
          setSearchOpen(true);
        },
        help: () => setHelpOpen(true),
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, home]);

  const dialogs = (
    <>
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} fallbackFocus={menuButtonRef} />
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} fallbackFocus={menuButtonRef} />
    </>
  );

  // One single tree for both: the page keeps its place in it, so turning a phone or resizing
  // the window does not build the page again (what was being typed would be lost).
  return (
    // The window never scrolls: only the areas inside do. Each scrolling area is a positioning
    // context ("relative"), otherwise absolutely positioned pieces inside it (screen-reader
    // texts, formulas…) are placed against the page and make it taller than the screen.
    <div
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-fg"
      data-testid="app-frame"
    >
      <ServerDownBanner />
      <div className={cn("flex min-h-0 flex-1", mobile && "flex-col")}>
        {mobile ? (
          <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-surface-muted px-2">
            <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
              <DialogPrimitive.Trigger asChild>
                <IconButton ref={menuButtonRef} label={t("nav.open_menu")} icon={<Menu size={20} aria-hidden />} />
              </DialogPrimitive.Trigger>
              <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-overlay" />
                <DialogPrimitive.Content
                  aria-describedby={undefined}
                  onOpenAutoFocus={() => {
                    windowNext.current = false;
                  }}
                  onCloseAutoFocus={(event) => {
                    if (windowNext.current) event.preventDefault();
                  }}
                  // Choosing a page (any link of the drawer) closes it.
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest("a")) setDrawerOpen(false);
                  }}
                  className="fixed inset-y-0 left-0 z-50 flex w-[min(18rem,85vw)] flex-col bg-surface-muted text-fg shadow-pop"
                >
                  <DialogPrimitive.Title className="sr-only">{t("nav.menu")}</DialogPrimitive.Title>
                  <SidebarContent
                    onSearch={openSearch}
                    onShortcuts={openHelp}
                    onLeave={() => setDrawerOpen(false)}
                    corner={
                      <DialogPrimitive.Close asChild>
                        <IconButton label={t("nav.close_menu")} icon={<X size={18} aria-hidden />} />
                      </DialogPrimitive.Close>
                    }
                  />
                </DialogPrimitive.Content>
              </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
            <div ref={setHeaderSlot} className="peer flex min-w-0 flex-1 items-center gap-1 empty:hidden" />
            <Link
              to={home}
              className="mr-auto flex min-h-11 items-center rounded-md px-1 peer-not-empty:hidden"
              aria-label={t("nav.home")}
            >
              <Logo size={22} />
            </Link>
            <Link
              to={home}
              aria-label={t("nav.new_conversation")}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <SquarePen size={18} aria-hidden />
            </Link>
          </header>
        ) : folded ? (
          <aside
            aria-label={t("nav.sidebar")}
            className="flex w-14 shrink-0 flex-col items-center gap-1 bg-surface-muted py-2"
          >
            <IconButton
              label={t("nav.open_sidebar")}
              icon={<PanelLeftOpen size={18} aria-hidden />}
              onClick={toggle}
            />
            <WorkspaceSwitcher compact />
            <Link
              to={home}
              aria-label={t("nav.new_conversation")}
              className="inline-flex size-10 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <SquarePen size={18} aria-hidden />
            </Link>
            <IconButton label={t("nav.search")} icon={<Search size={18} aria-hidden />} onClick={openSearch} />
            <div className="mt-auto">
              <UserMenu compact onShortcuts={openHelp} />
            </div>
          </aside>
        ) : (
          <aside
            aria-label={t("nav.sidebar")}
            className="flex w-68 shrink-0 flex-col bg-surface-muted"
          >
            <SidebarContent
              onSearch={openSearch}
              onShortcuts={openHelp}
              corner={
                <IconButton
                  label={t("nav.collapse_sidebar")}
                  icon={<PanelLeftClose size={18} aria-hidden />}
                  onClick={toggle}
                />
              }
            />
          </aside>
        )}
        <div
          className={cn("relative flex-1 overflow-y-auto", mobile ? "min-h-0" : "min-w-0")}
          data-scroll-area
        >
          <HeaderSlotContext.Provider value={mobile ? headerSlot : undefined}>
            <SidebarRoomContext.Provider value={setPageNeeds}>
              <Outlet />
            </SidebarRoomContext.Provider>
          </HeaderSlotContext.Provider>
        </div>
      </div>
      {dialogs}
    </div>
  );
}
