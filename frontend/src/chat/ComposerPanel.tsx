import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Dialog, Popover } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "../components/ui/cn.ts";
import { popoverClass } from "../components/ui/popoverStyles.ts";
import { MOBILE, useMediaQuery } from "../layout/useMediaQuery.ts";

/**
 * The menu « + » of the composer: a popover above its button on a computer, a sheet at the
 * bottom of the screen, with a title, on a phone. Its content scrolls when it is long.
 */
export default function ComposerPanel({
  trigger,
  title,
  open,
  onOpenChange,
  onCloseAutoFocus,
  children,
}: {
  /** The button that opens it. */
  trigger: ReactNode;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When it closes, before the focus goes back to the trigger. */
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const phone = useMediaQuery(MOBILE);
  const body = <div className="relative min-h-0 flex-1 overflow-y-auto p-1.5">{children}</div>;

  if (phone) {
    return (
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay" />
          <Dialog.Content
            aria-describedby={undefined}
            onCloseAutoFocus={onCloseAutoFocus}
            className={cn(
              "fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border-t border-border",
              "bg-surface text-fg shadow-pop animate-pop pb-[env(safe-area-inset-bottom)]",
            )}
          >
            <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border-strong" />
            <div className="flex shrink-0 items-center gap-2 border-b border-border py-1 pr-1.5 pl-4">
              <Dialog.Title className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{title}</Dialog.Title>
              <Dialog.Close
                aria-label={t("actions.close")}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
              >
                <X size={16} aria-hidden />
              </Dialog.Close>
            </div>
            {body}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          onCloseAutoFocus={onCloseAutoFocus}
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label={title}
          className={cn(
            popoverClass,
            // Never taller than the room left above the button.
            "flex max-h-[min(70dvh,32rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden",
          )}
        >
          {body}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
