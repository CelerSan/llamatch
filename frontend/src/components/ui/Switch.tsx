import { type ReactNode, useId } from "react";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "./cn.ts";

type SwitchProps = {
  label: ReactNode;
  /** Explanation read by screen readers only. */
  description?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
};

/** On/off switch with its label (Space or Enter toggles it). */
export default function Switch({ label, description, className, ...props }: SwitchProps) {
  const id = useId();
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <SwitchPrimitive.Root
        id={id}
        aria-describedby={description ? `${id}-description` : undefined}
        className={cn(
          "relative inline-flex h-6 min-h-0 w-11 shrink-0 cursor-pointer items-center rounded-full border",
          "border-border-strong bg-surface-muted transition-colors",
          "data-[state=checked]:border-accent data-[state=checked]:bg-accent",
          "disabled:cursor-not-allowed disabled:opacity-50",
          // Touch area of 44 px on a phone, around the 24 px drawn.
          "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2.75",
        )}
        {...props}
      >
        <SwitchPrimitive.Thumb
          className={cn(
            "block size-4.5 translate-x-0.5 rounded-full bg-fg-muted shadow-card transition-transform",
            "data-[state=checked]:translate-x-[1.375rem] data-[state=checked]:bg-accent-fg",
          )}
        />
      </SwitchPrimitive.Root>
      <label htmlFor={id} className="text-sm text-fg">
        {label}
      </label>
      {description && (
        <span id={`${id}-description`} hidden>
          {description}
        </span>
      )}
    </div>
  );
}
