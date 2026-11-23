import { type ReactNode, useId } from "react";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "./cn.ts";

type SwitchProps = {
  label: ReactNode;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
};

/** On/off switch with its label (Space or Enter toggles it). */
export default function Switch({ label, className, ...props }: SwitchProps) {
  const id = useId();
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <SwitchPrimitive.Root
        id={id}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border",
          "border-border-strong bg-surface-muted transition-colors",
          "data-[state=checked]:border-accent data-[state=checked]:bg-accent",
          "disabled:cursor-not-allowed disabled:opacity-50",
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
    </div>
  );
}
