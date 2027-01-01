import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn.ts";
import Tooltip from "./Tooltip.tsx";

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** What the button does: read by screen readers and shown in a tooltip. */
  label: string;
  icon: ReactNode;
  size?: "sm" | "md";
  ref?: React.Ref<HTMLButtonElement>;
};

/** A square button showing only an icon, with a tooltip. */
export default function IconButton({
  label,
  icon,
  size = "md",
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <Tooltip content={label}>
      <button
        type={type}
        aria-label={label}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors",
          "hover:bg-surface-hover hover:text-fg disabled:pointer-events-none disabled:opacity-50",
          size === "sm" ? "size-8 max-md:size-11" : "size-10 max-md:size-11",
          className,
        )}
        {...props}
      >
        {icon}
      </button>
    </Tooltip>
  );
}
