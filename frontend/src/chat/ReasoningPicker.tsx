import { useTranslation } from "react-i18next";
import { Brain, Check } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { cn } from "../components/ui/cn.ts";
import { popoverClass } from "../components/ui/popoverStyles.ts";
import ComposerPill from "./ComposerPill.tsx";

export type ReasoningLevel = "auto" | "off" | "low" | "medium" | "high";

// Names: chat:reasoning.levels.<value> (menu) and chat:reasoning.short.<value> (button).
const LEVELS: { value: ReasoningLevel }[] = [
  { value: "auto" },
  { value: "off" },
  { value: "low" },
  { value: "medium" },
  { value: "high" },
];

/** Reasoning level of the composer (step 32d), kept per conversation. « auto »: the model's
 * own settings. The effect depends on the model (some only know « on / off »). */
export default function ReasoningPicker({
  level,
  onChange,
}: {
  level: ReasoningLevel;
  onChange: (level: ReasoningLevel) => void;
}) {
  const { t } = useTranslation("chat");
  const current = LEVELS.find((l) => l.value === level) ?? LEVELS[0];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <ComposerPill
          aria-label={t("reasoning.level")}
          icon={<Brain aria-hidden />}
          label={t(`reasoning.short.${current.value}`)}
          active={level !== "auto"}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className={cn(popoverClass, "w-72 max-w-[calc(100vw-2rem)] p-1.5")}
        >
          <DropdownMenu.Label className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-fg-muted">
            {t("reasoning.level")}
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={level}
            onValueChange={(value) => onChange(value as ReasoningLevel)}
          >
            {LEVELS.map((l) => (
              <DropdownMenu.RadioItem
                key={l.value}
                value={l.value}
                className={cn(
                  "flex cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-fg outline-none select-none",
                  "data-[highlighted]:bg-surface-hover",
                )}
              >
                <span className="flex-1">{t(`reasoning.levels.${l.value}`)}</span>
                <DropdownMenu.ItemIndicator>
                  <Check size={14} aria-hidden className="text-accent" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <p className="px-2.5 py-1 text-xs text-fg-muted">
            {t("reasoning.depends")}
          </p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
