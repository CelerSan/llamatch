import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import Dialog from "../components/ui/Dialog.tsx";
import { SHORTCUTS } from "./shortcuts.ts";

/** Ctrl + /: the list of keyboard shortcuts. */
export default function ShortcutsDialog({
  open,
  onOpenChange,
  fallbackFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fallbackFocus?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation("layout");
  return (
    <Dialog title={t("shortcuts.title")} open={open} onOpenChange={onOpenChange} fallbackFocus={fallbackFocus}>
      <dl className="divide-y divide-border">
        {SHORTCUTS.map((shortcut) => (
          <div key={shortcut.label} className="flex items-center justify-between gap-4 py-2 text-sm">
            <dt className="text-fg">{t(`shortcuts.${shortcut.label}`)}</dt>
            <dd className="flex shrink-0 items-center gap-1">
              {shortcut.keys.map((key, index) => (
                <span key={key} className="flex items-center gap-1">
                  {index > 0 && <span className="text-fg-muted">+</span>}
                  <kbd className="rounded-md border border-border-strong bg-surface-muted px-1.5 py-0.5 font-sans text-xs text-fg">
                    {t(`keys.${key}`, { defaultValue: key })}
                  </kbd>
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
