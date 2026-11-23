const KEY = "llamatch.sidebar-collapsed";

/** Whether the sidebar was folded (remembered in this browser only; never required). */
export function loadSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(KEY, collapsed ? "1" : "0");
  } catch {
    // Storage unavailable (private window…): the choice lasts until the page is reloaded.
  }
}
