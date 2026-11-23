import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Collapsible as CollapsiblePrimitive } from "radix-ui";
import { cn } from "./cn.ts";

type CollapsibleProps = {
  title: ReactNode;
  /** Small icon before the title (e.g. a brain for reasoning). */
  icon?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
};

/** A titled block whose content can be shown or hidden (Enter or Space on the title). */
export default function Collapsible({
  title,
  icon,
  children,
  className,
  ...props
}: CollapsibleProps) {
  return (
    <CollapsiblePrimitive.Root className={cn("group/collapsible", className)} {...props}>
      <CollapsiblePrimitive.Trigger
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-fg-muted",
          "hover:bg-surface-hover hover:text-fg disabled:pointer-events-none disabled:opacity-50",
        )}
      >
        <ChevronRight
          aria-hidden
          size={16}
          className="transition-transform group-data-[state=open]/collapsible:rotate-90"
        />
        {icon}
        {title}
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePrimitive.Content className="mt-2 border-l-2 border-border pl-4 text-sm text-fg-muted">
        {children}
      </CollapsiblePrimitive.Content>
    </CollapsiblePrimitive.Root>
  );
}
