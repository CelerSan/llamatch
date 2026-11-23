import { useTranslation } from "react-i18next";
import type { FormEvent, ReactNode } from "react";

type SettingsCardProps = {
  /** id of the title: names the section (region) for screen readers. */
  titleId: string;
  title: string;
  /** One line under the title. */
  description: ReactNode;
  /** A Lucide icon, shown in a soft square before the title. */
  icon: ReactNode;
  /** Short state shown at the right of the header (a Badge). */
  status?: ReactNode;
  onSubmit: (event: FormEvent) => void;
  /** Unsaved changes: said next to the buttons. */
  dirty?: boolean;
  /** Buttons at the bottom right (« Enregistrer » first). */
  actions: ReactNode;
  /** A short note under the buttons (e.g. why a button is off). */
  footnote?: ReactNode;
  children?: ReactNode;
};

/** One block of machine settings (Administration > Audio et vidéo): a header with its state,
 * the fields, then the same footer everywhere (unsaved changes, « Enregistrer »). */
export default function SettingsCard({
  titleId,
  title,
  description,
  icon,
  status,
  onSubmit,
  dirty = false,
  actions,
  footnote,
  children,
}: SettingsCardProps) {
  const { t } = useTranslation("admin");
  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-xl bg-surface ring-1 ring-border">
      <form onSubmit={onSubmit}>
        <div className="flex items-start gap-3 p-4 sm:p-5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-strong [&_svg]:size-[18px]">
            {icon}
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h2 id={titleId} className="font-semibold">
                {title}
              </h2>
              {status}
            </div>
            <p className="text-sm text-fg-muted">{description}</p>
          </div>
        </div>
        {children && <div className="space-y-5 px-4 pb-5 sm:px-5">{children}</div>}
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-border px-4 py-3 sm:px-5">
          {dirty && (
            <p className="mr-auto text-xs text-fg-muted">
              {t("unsaved")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">{actions}</div>
          {footnote && <p className="w-full text-right text-xs text-fg-muted">{footnote}</p>}
        </div>
      </form>
    </section>
  );
}

/** A small titled group of related fields inside a SettingsCard. */
export function FieldGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-[0.6875rem] font-semibold tracking-wider text-fg-muted uppercase">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}
