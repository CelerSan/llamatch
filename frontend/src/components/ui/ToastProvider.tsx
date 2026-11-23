import { useTranslation } from "react-i18next";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";
import { Toast as ToastPrimitive } from "radix-ui";
import { cn } from "./cn.ts";
import { ToastContext, type ToastInput, type ToastTone } from "./toastContext.ts";

const ICONS: Record<ToastTone, ReactNode> = {
  info: <Info size={18} aria-hidden className="text-info" />,
  success: <CircleCheck size={18} aria-hidden className="text-success" />,
  error: <CircleAlert size={18} aria-hidden className="text-danger" />,
};

type Shown = ToastInput & { id: number };

/** Notifications at the bottom right. They close by themselves (5 s), with the close
 * button, or with Escape; F8 moves the focus to them. */
export default function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [toasts, setToasts] = useState<Shown[]>([]);
  const notify = useCallback((toast: ToastInput) => {
    setToasts((list) => [...list, { ...toast, id: Date.now() + Math.random() }]);
  }, []);
  const remove = (id: number) => setToasts((list) => list.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={notify}>
      <ToastPrimitive.Provider label={t("notifications.label")} duration={5000}>
        {children}
        {toasts.map((toast) => (
          <ToastPrimitive.Root
            key={toast.id}
            type={toast.tone === "error" ? "foreground" : "background"}
            onOpenChange={(open) => !open && remove(toast.id)}
            className={cn(
              "flex items-start gap-3 rounded-lg border border-border bg-surface p-4 text-fg shadow-pop animate-pop",
            )}
          >
            {ICONS[toast.tone ?? "info"]}
            <div className="min-w-0 flex-1">
              <ToastPrimitive.Title className="text-sm font-medium">{toast.title}</ToastPrimitive.Title>
              {toast.description && (
                <ToastPrimitive.Description className="mt-0.5 text-sm text-fg-muted">
                  {toast.description}
                </ToastPrimitive.Description>
              )}
            </div>
            <ToastPrimitive.Close
              aria-label={t("notifications.close")}
              className="-m-1 inline-flex size-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <X size={16} aria-hidden />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        ))}
        <ToastPrimitive.Viewport className="fixed right-4 bottom-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 outline-none" />
      </ToastPrimitive.Provider>
    </ToastContext.Provider>
  );
}
