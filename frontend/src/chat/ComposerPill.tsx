import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../components/ui/cn.ts";

type ComposerPillProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: ReactNode;
  /** Visible text (hidden on a phone, where only the icon shows). */
  label: ReactNode;
  /** The option changes what is sent (accent colours). */
  active?: boolean;
  /** Small dot on the icon (e.g. personal settings saved). */
  dot?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
};

/**
 * One option of the composer's toolbar (Réglages, Réflexion, Outils): same size, same
 * inactive and active looks. Accepts the props of a Radix trigger (asChild).
 */
export default function ComposerPill({
  icon,
  label,
  active = false,
  dot = false,
  className,
  type = "button",
  ...props
}: ComposerPillProps) {
  return (
    <button
      type={type}
      className={cn(
        "relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors",
        "disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
        active
          ? "bg-accent-soft text-accent-strong"
          : "text-fg-muted hover:bg-surface-hover hover:text-fg data-[state=open]:bg-surface-hover data-[state=open]:text-fg",
        className,
      )}
      {...props}
    >
      {icon}
      <span className="max-sm:sr-only">{label}</span>
      {dot && (
        <span aria-hidden className="absolute top-1 left-5 size-1.5 rounded-full bg-accent ring-2 ring-surface" />
      )}
    </button>
  );
}
