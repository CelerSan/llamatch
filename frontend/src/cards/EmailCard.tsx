import { useTranslation } from "react-i18next";
import { Copy, Mail } from "lucide-react";
import { useState } from "react";
import Button from "../components/ui/Button.tsx";
import { cn } from "../components/ui/cn.ts";
import { useToast } from "../components/ui/toastContext.ts";
import { type EmailData, mailtoLink } from "./cardData.ts";

/** An e-mail card (step 39b): one to three variants in tabs, « Copier » and « Ouvrir dans ma
 * messagerie » (a mailto: link: Llamatch sends nothing). */
export default function EmailCard({ data }: { data: EmailData }) {
  const { t } = useTranslation("chat");
  const notify = useToast();
  const [shown, setShown] = useState(0);
  const variant = data.variants[Math.min(shown, data.variants.length - 1)];
  const label = (i: number) => data.variants[i].label ?? t("card.email_variant", { number: i + 1 });

  async function copy() {
    try {
      await navigator.clipboard.writeText(
        `${t("card.email_subject")} : ${variant.subject}\n\n${variant.body}`,
      );
      notify({ title: t("actions.copied_clipboard"), tone: "success" });
    } catch {
      notify({ title: t("actions.copy_failed"), tone: "error" });
    }
  }

  function onKey(event: React.KeyboardEvent, i: number) {
    const count = data.variants.length;
    const next =
      event.key === "ArrowRight" ? (i + 1) % count : event.key === "ArrowLeft" ? (i + count - 1) % count : null;
    if (next === null) return;
    event.preventDefault();
    setShown(next);
    document.getElementById(`${tabId}-${next}`)?.focus();
  }
  const tabId = `email-${data.title.replace(/\W+/g, "-")}`;

  return (
    <div className="flex flex-col gap-3">
      {data.variants.length > 1 && (
        <div role="tablist" aria-label={t("card.email_variants")} className="flex flex-wrap gap-1">
          {data.variants.map((_, i) => (
            <button
              key={i}
              id={`${tabId}-${i}`}
              type="button"
              role="tab"
              aria-selected={i === shown}
              tabIndex={i === shown ? 0 : -1}
              onClick={() => setShown(i)}
              onKeyDown={(event) => onKey(event, i)}
              className={cn(
                "rounded-md px-3 py-1 text-sm transition-colors",
                i === shown ? "bg-accent-soft font-medium text-fg" : "text-fg-muted hover:bg-surface-hover",
              )}
            >
              {label(i)}
            </button>
          ))}
        </div>
      )}
      <div role={data.variants.length > 1 ? "tabpanel" : undefined} className="flex flex-col gap-2">
        <p className="text-sm text-fg">
          <span className="text-fg-muted">{t("card.email_subject")} : </span>
          <span className="font-medium">{variant.subject}</span>
        </p>
        <p className="whitespace-pre-wrap rounded-lg bg-surface-muted p-3 text-sm text-fg">{variant.body}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" icon={<Copy size={16} aria-hidden />} onClick={() => void copy()}>
          {t("card.email_copy")}
        </Button>
        <a
          href={mailtoLink(variant.subject, variant.body)}
          className="inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium text-fg hover:bg-surface-hover"
        >
          <Mail size={16} aria-hidden />
          {t("card.email_open")}
        </a>
      </div>
    </div>
  );
}
