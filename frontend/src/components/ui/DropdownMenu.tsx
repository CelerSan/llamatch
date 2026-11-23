import type { ReactNode } from "react";
import { DropdownMenu as MenuPrimitive } from "radix-ui";
import { cn } from "./cn.ts";
import { popoverClass } from "./popoverStyles.ts";

export type MenuEntry =
  | {
      label: string;
      icon?: ReactNode;
      onSelect: () => void;
      danger?: boolean;
      disabled?: boolean;
    }
  | "separator";

type DropdownMenuProps = {
  /** The button that opens the menu (a Button or IconButton). */
  trigger: ReactNode;
  items: MenuEntry[];
  align?: "start" | "center" | "end";
  label?: string;
};

/** A menu opened by a button. Keyboard: Enter/Space/↓ opens, arrows move, Escape closes. */
export default function DropdownMenu({ trigger, items, align = "start", label }: DropdownMenuProps) {
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger asChild>{trigger}</MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Content
          align={align}
          sideOffset={6}
          aria-label={label}
          className={cn(popoverClass, "min-w-48 p-1")}
        >
          {items.map((item, index) =>
            item === "separator" ? (
              <MenuPrimitive.Separator key={`sep-${index}`} className="my-1 h-px bg-border" />
            ) : (
              <MenuPrimitive.Item
                key={item.label}
                disabled={item.disabled}
                onSelect={item.onSelect}
                className={cn(
                  "flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none select-none",
                  "data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50",
                  item.danger ? "text-danger" : "text-fg",
                )}
              >
                {item.icon && <span className="text-current [&_svg]:size-4">{item.icon}</span>}
                {item.label}
              </MenuPrimitive.Item>
            ),
          )}
        </MenuPrimitive.Content>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
