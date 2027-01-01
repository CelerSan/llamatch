import { type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { HeaderSlotContext } from "./headerSlot.ts";

/** The line at the top of a conversation: on a phone, it goes in the bar of the application
 * (in place of the logo). */
export default function PageHeader({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderSlotContext);
  if (slot === undefined)
    return <header className="flex h-14 shrink-0 items-center gap-2 px-3">{children}</header>;
  return slot && createPortal(children, slot);
}
