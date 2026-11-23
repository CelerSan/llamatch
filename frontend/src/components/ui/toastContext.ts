import { createContext, useContext } from "react";

export type ToastTone = "info" | "success" | "error";
export type ToastInput = { title: string; description?: string; tone?: ToastTone };

export const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

/** Shows a notification: const notify = useToast(); notify({ title: "Enregistré" }). */
export function useToast() {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error("useToast must be used inside <ToastProvider>");
  return notify;
}
