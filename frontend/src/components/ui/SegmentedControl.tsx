import type { ReactNode } from "react";
import { ToggleGroup } from "radix-ui";
import { cn } from "./cn.ts";
import Tooltip from "./Tooltip.tsx";

export type SegmentTone = "accent" | "warning" | "neutral";

export type Segment<T extends string> = {
  value: T;
  label: ReactNode;
  /** Short explanation shown in a tooltip. */
  hint?: string;
  /** Colour of the segment when it is chosen. */
  tone?: SegmentTone;
};

type SegmentedControlProps<T extends string> = {
  /** Name read by screen readers (e.g. « Mode de calculator »). */
  label: string;
  value: T;
  options: Segment<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
};

const CHOSEN: Record<SegmentTone, string> = {
  accent: "aria-checked:bg-accent-soft aria-checked:text-accent-strong",
  warning: "aria-checked:bg-warning-soft aria-checked:text-warning",
  neutral: "aria-checked:bg-surface-hover aria-checked:text-fg",
};

/**
 * A small set of exclusive choices shown side by side (radio group).
 * Keyboard: Tab reaches the group, arrows move between choices, Space or Enter picks one
 * (moving alone never changes the value).
 */
export default function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  className,
}: SegmentedControlProps<T>) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      disabled={disabled}
      // Clicking the chosen segment again would empty the value: keep it.
      onValueChange={(next) => next && onChange(next as T)}
      className={cn(
        "inline-flex shrink-0 rounded-md bg-surface-muted p-0.5 ring-1 ring-border",
        disabled && "opacity-60",
        className,
      )}
    >
      {options.map((option) => {
        const item = (
          <ToggleGroup.Item
            key={option.value}
            value={option.value}
            className={cn(
              "h-7 rounded-[0.5rem] px-2.5 text-xs font-medium whitespace-nowrap text-fg-muted transition-colors",
              "hover:text-fg aria-checked:shadow-card disabled:cursor-not-allowed",
              CHOSEN[option.tone ?? "accent"],
            )}
          >
            {option.label}
          </ToggleGroup.Item>
        );
        return option.hint ? (
          <Tooltip key={option.value} content={option.hint}>
            {item}
          </Tooltip>
        ) : (
          item
        );
      })}
    </ToggleGroup.Root>
  );
}
