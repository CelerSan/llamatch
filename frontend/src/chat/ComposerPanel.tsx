import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Dialog, Popover } from "radix-ui";
import { type ReactNode, useId } from "react";
import { cn } from "../components/ui/cn.ts";
import { popoverClass } from "../components/ui/popoverStyles.ts";
import { MOBILE, useMediaQuery } from "../layout/useMediaQuery.ts";

type ComposerPanelProps = {
  /** The pill that opens the panel. */
  trigger: ReactNode;
  title: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Scrolls when it is long; the title (and the footer) stay in place. */
  children: ReactNode;
  footer?: ReactNode;
};

function Header({ titleId, title, description, onClose }: {
  titleId: string;
  title: ReactNode;
  description?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-start gap-2 border-b border-border px-4 py-3">
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="truncate text-sm font-semibold text-fg">
          {title}
        </h2>
        {description && <p className="text-xs text-fg-muted">{description}</p>}
      </div>
      <button
        type="button"
        aria-label={t("actions.close")}
        onClick={onClose}
        className="-mt-0.5 -mr-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}

/**
 * A panel opened from the composer's toolbar: a popover above its pill on a computer, a sheet
 * at the bottom of the screen on a phone. Fixed header, scrolling body, optional footer.
 */
export default function ComposerPanel({
  trigger,
  title,
  description,
  open,
  onOpenChange,
  children,
  footer,
}: ComposerPanelProps) {
  const titleId = useId();
  const phone = useMediaQuery(MOBILE);
  const body = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      {footer && <div className="shrink-0 border-t border-border px-4 py-3">{footer}</div>}
    </>
  );

  if (phone) {
    return (
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay" />
          <Dialog.Content
            aria-describedby={undefined}
            className={cn(
              "fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border-t border-border",
              "bg-surface text-fg shadow-pop animate-pop pb-[env(safe-area-inset-bottom)]",
            )}
          >
            <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border-strong" />
            <Header
              titleId={titleId}
              title={<Dialog.Title asChild><span>{title}</span></Dialog.Title>}
              description={description}
              onClose={() => onOpenChange(false)}
            />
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
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby={titleId}
          className={cn(
            popoverClass,
            // Never taller than the room left above the pill (else its header would leave the screen).
            "flex max-h-[min(70dvh,32rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden",
          )}
        >
          <Header titleId={titleId} title={title} description={description} onClose={() => onOpenChange(false)} />
          {body}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
