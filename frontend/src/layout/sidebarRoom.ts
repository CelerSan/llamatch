import { createContext, useContext, useEffect } from "react";

/** Width of the open sidebar (w-68). */
export const SIDEBAR_WIDTH = 272;

/** How a page tells the layout the width it needs (0: nothing special). */
export const SidebarRoomContext = createContext<(needed: number) => void>(() => {});

/** While the window is too narrow for the open sidebar and `needed` pixels of page, the
 * sidebar is folded. Nothing is remembered: it comes back as soon as the page needs less. */
export function useSidebarRoom(needed: number) {
  const ask = useContext(SidebarRoomContext);
  useEffect(() => {
    ask(needed);
    return () => ask(0);
  }, [ask, needed]);
}
