import type { ReactNode } from "react";

/** One block of the workspace settings whose changes are saved at once: icon, title, help. */
export default function SettingsSection({
  titleId,
  title,
  description,
  icon,
  children,
}: {
  titleId: string;
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-xl bg-surface ring-1 ring-border">
      <div className="flex items-start gap-3 p-4 sm:p-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-strong [&_svg]:size-[18px]">
          {icon}
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 id={titleId} className="font-semibold">
            {title}
          </h2>
          <p className="text-sm text-fg-muted">{description}</p>
        </div>
      </div>
      <div className="px-4 pb-5 sm:px-5">{children}</div>
    </section>
  );
}
