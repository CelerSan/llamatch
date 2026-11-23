import type { ReactNode } from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { cn } from "./cn.ts";
import { popoverClass } from "./popoverStyles.ts";

type TooltipProps = {
  content: ReactNode;
  /** The element described by the tooltip (must accept a ref, e.g. a button). */
  children: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
};

/** A short hint shown on hover or keyboard focus; Escape hides it. */
export default function Tooltip({ content, children, side = "top" }: TooltipProps) {
  return (
    <TooltipPrimitive.Provider delayDuration={400} skipDelayDuration={200}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={6}
            className={cn(popoverClass, "rounded-md px-2.5 py-1.5 text-xs")}
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
