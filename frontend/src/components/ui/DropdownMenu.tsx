import { type ReactNode, useId } from "react";
import { Check } from "lucide-react";
import { DropdownMenu as MenuPrimitive } from "radix-ui";
import { Link } from "react-router";
import { cn } from "./cn.ts";
import { menuItemClass, popoverClass } from "./popoverStyles.ts";

export type MenuEntry =
  | ({
      /** Needed when two entries may have the same label. */
      id?: string;
      label: string;
      icon?: ReactNode;
      danger?: boolean;
      disabled?: boolean;
      /** Set (true or false) for a choice among several: a tick marks the current one. */
      checked?: boolean;
    } & (
      | { onSelect: () => void; to?: undefined }
      /** A page to go to: a real link (it can be opened in another tab). */
      | { to: string; onSelect?: undefined }
    ))
  | "separator";

type DropdownMenuProps = {
  /** The button that opens the menu (a Button or IconButton). */
  trigger: ReactNode;
  items: MenuEntry[];
  align?: "start" | "center" | "end";
  label?: string;
  /** As wide as its button. */
  wide?: boolean;
  /** Information under the entries (read out when the menu opens). */
  note?: ReactNode;
};

function entry(item: MenuEntry, index: number) {
  if (item === "separator")
    return <MenuPrimitive.Separator key={`sep-${index}`} className="mx-2.5 my-1.5 h-px bg-border" />;
  const content = (
    <>
      {item.icon && <span className="text-current [&_svg]:size-4">{item.icon}</span>}
      {item.checked === undefined ? (
        item.label
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.checked && <Check size={14} aria-hidden className="shrink-0 text-accent" />}
        </>
      )}
    </>
  );
  return (
    <MenuPrimitive.Item
      key={item.id ?? item.label}
      {...(item.checked !== undefined && { role: "menuitemradio", "aria-checked": item.checked })}
      asChild={item.to !== undefined}
      disabled={item.disabled}
      onSelect={item.onSelect}
      className={cn(menuItemClass, item.danger ? "text-danger" : "text-fg")}
    >
      {item.to !== undefined ? <Link to={item.to}>{content}</Link> : content}
    </MenuPrimitive.Item>
  );
}

/** A menu opened by a button. Keyboard: Enter/Space/↓ opens, arrows move, Escape closes. */
export default function DropdownMenu({ trigger, items, align = "start", label, wide = false, note }: DropdownMenuProps) {
  const noteId = useId();
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger asChild>{trigger}</MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Content
          align={align}
          sideOffset={6}
          aria-label={label}
          aria-describedby={note ? noteId : undefined}
          collisionPadding={8}
          className={cn(
            popoverClass,
            "relative max-h-(--radix-dropdown-menu-content-available-height) max-w-72 min-w-48 overflow-y-auto p-1.5",
            !!note && "w-72",
            wide && "w-(--radix-dropdown-menu-trigger-width)",
          )}
        >
          {items.map((item, index) => entry(item, index))}
          {note && (
            <div id={noteId} role="group" className="mt-1.5 rounded-md bg-surface-muted px-2.5 py-2">
              {note}
            </div>
          )}
        </MenuPrimitive.Content>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
