/** Shared look of everything that floats (tooltips, menus, panels). */
export const floatingClass = "z-50 border border-border bg-surface text-fg shadow-pop animate-pop";
/** Menus and panels: the same, with the corners of a card. */
export const popoverClass = `${floatingClass} rounded-xl`;
/** One line of a menu (40 px high; 44 px on a phone). Its corners follow those of the menu,
 * which leaves 6 px around it. */
export const menuItemClass =
  "flex min-h-10 cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none select-none " +
  "max-md:min-h-11 data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50";
