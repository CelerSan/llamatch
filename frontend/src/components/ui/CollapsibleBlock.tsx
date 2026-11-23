import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Collapsible } from "radix-ui";
import { cn } from "./cn.ts";
import Spinner from "./Spinner.tsx";

type CollapsibleBlockProps = {
  title: ReactNode;
  icon?: ReactNode;
  /** Work in progress: a small loading indicator replaces the icon. */
  busy?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
};

/**
 * A titled block whose content folds away (reasoning, tool calls since step 32a).
 * Folded by default; opens and closes with a short height animation (none if the system asks
 * for less motion). Keyboard: Enter or Space on the title.
 */
export default function CollapsibleBlock({
  title,
  icon,
  busy = false,
  children,
  className,
  ...props
}: CollapsibleBlockProps) {
  return (
    <Collapsible.Root className={cn("group/block", className)} {...props}>
      <Collapsible.Trigger
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 -ml-1.5 text-sm text-fg-muted",
          "transition-colors hover:bg-surface-hover hover:text-fg",
        )}
      >
        {busy ? <Spinner size={16} label={null} /> : icon}
        <span>{title}</span>
        <ChevronRight
          aria-hidden
          size={14}
          className="transition-transform group-data-[state=open]/block:rotate-90"
        />
      </Collapsible.Trigger>
      <Collapsible.Content className="collapsible-content overflow-hidden">
        <div className="mt-2 border-l-2 border-border pl-4 text-fg-muted">{children}</div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
