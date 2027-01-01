import { createContext } from "react";

/** Where a page puts its header on a phone: inside the bar at the top of the screen, so that
 * there is only one. undefined: on a computer, the page draws its own; null: not there yet. */
export const HeaderSlotContext = createContext<HTMLElement | null | undefined>(undefined);
