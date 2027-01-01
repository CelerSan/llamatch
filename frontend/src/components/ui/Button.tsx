import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn.ts";
import Spinner from "./Spinner.tsx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover",
  secondary: "border border-border bg-surface text-fg hover:bg-surface-hover",
  ghost: "text-fg hover:bg-surface-hover",
  danger: "bg-danger text-surface hover:opacity-90",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 px-3 text-sm max-md:h-11",
  md: "h-10 gap-2 px-4 text-sm max-md:h-11",
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Icon shown before the text (a Lucide icon). */
  icon?: ReactNode;
  /** Shows a spinner and disables the button. */
  loading?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
};

export default function Button({
  variant = "primary",
  size = "md",
  icon,
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md font-medium transition-colors",
        "disabled:pointer-events-none disabled:opacity-50",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    >
      {loading ? <Spinner size={16} label={null} /> : icon}
      {children}
    </button>
  );
}
