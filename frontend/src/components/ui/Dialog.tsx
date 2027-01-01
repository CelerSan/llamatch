import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useConfirmLeave } from "../../unsaved/unsavedContext.ts";
import { cn } from "./cn.ts";

type DialogProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Optional button that opens the dialog (otherwise use open/onOpenChange). */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Buttons at the bottom (e.g. Cancel / Confirm). */
  footer?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Gets the focus on closing when the button that opened the window went away. */
  fallbackFocus?: RefObject<HTMLElement | null>;
  /** The window holds a form (see useUnsavedChanges): a click beside it, Escape or the cross
   * asks before losing what was typed. */
  keepsInput?: boolean;
};

/** What had the focus when the window opened: for a line of a menu, the button of this menu. */
function findOrigin() {
  const focused = document.activeElement;
  const menu = focused?.closest('[role="menu"]');
  const origin = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : focused;
  return origin instanceof HTMLElement && origin !== document.body ? origin : null;
}

/** Gives the focus back when the window goes away. Radix only does it for a window that has
 * its own `trigger`; nothing is done if the focus already went somewhere. */
function ReturnFocus({ fallback }: { fallback?: RefObject<HTMLElement | null> }) {
  const [origin] = useState(findOrigin);
  useEffect(
    () => () => {
      setTimeout(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        (origin?.isConnected ? origin : fallback?.current)?.focus();
      }, 0);
    },
    [origin, fallback],
  );
  return null;
}

/** A modal window. Escape or the close button closes it; focus stays inside while open. */
export default function Dialog({
  title,
  description,
  trigger,
  open,
  onOpenChange,
  footer,
  children,
  className,
  fallbackFocus,
  keepsInput = false,
}: DialogProps) {
  const { t } = useTranslation();
  const confirmLeave = useConfirmLeave();
  const change = (next: boolean) => {
    if (!next && keepsInput) confirmLeave(() => onOpenChange?.(false));
    else onOpenChange?.(next);
  };
  return (
    <DialogPrimitive.Root open={open} onOpenChange={change}>
      {trigger && <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          className={cn(
            "fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2",
            "rounded-xl border border-border bg-surface p-6 text-fg shadow-pop animate-pop",
            className,
          )}
        >
          <ReturnFocus fallback={fallbackFocus} />
          <div className="flex items-start justify-between gap-4">
            <DialogPrimitive.Title className="text-lg font-semibold tracking-tight">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label={t("actions.close")}
              className="-mt-1 -mr-2 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg max-md:-mt-2.5 max-md:-mr-3 max-md:size-11"
            >
              <X size={18} aria-hidden />
            </DialogPrimitive.Close>
          </div>
          {description ? (
            <DialogPrimitive.Description className="mt-1.5 text-sm text-fg-muted">
              {description}
            </DialogPrimitive.Description>
          ) : (
            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
          )}
          {children && <div className="mt-4">{children}</div>}
          {footer && <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
