import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Lightbulb } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { cn } from "../components/ui/cn.ts";
import { menuItemClass, popoverClass } from "../components/ui/popoverStyles.ts";

export type ReasoningLevel = "auto" | "off" | "low" | "medium" | "high";

// Names: chat:reasoning.levels.<value> (menu) and chat:reasoning.short.<value> (button).
const LEVELS: { value: ReasoningLevel }[] = [
  { value: "auto" },
  { value: "off" },
  { value: "low" },
  { value: "medium" },
  { value: "high" },
];

/** Reasoning level of the composer (step 32d), kept per conversation; the button always says
 * the current one. « auto »: the model's own settings. The effect depends on the model (some only know « on / off »). */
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
        <button
          type="button"
          className="inline-flex h-10 min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm text-fg transition-colors hover:bg-surface-hover data-[state=open]:bg-surface-hover max-md:h-11"
        >
          <Lightbulb size={18} aria-hidden className={cn("shrink-0", level === "auto" ? "text-fg-muted" : "text-accent")} />
          <span>
            {/* Where the input is narrow only the level is shown; screen readers always get both. */}
            <span className="@max-md:sr-only">{t("reasoning.button")}</span>{" "}
            {t(`reasoning.short.${current.value}`)}
          </span>
          <ChevronDown size={14} aria-hidden className="shrink-0 text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="end"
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
                className={cn(menuItemClass, "text-fg")}
              >
                <span className="flex-1">{t(`reasoning.levels.${l.value}`)}</span>
                <DropdownMenu.ItemIndicator>
                  <Check size={14} aria-hidden className="text-accent" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="mx-2.5 my-1.5 h-px bg-border" />
          <p className="px-2.5 py-1 text-xs text-fg-muted">
            {t("reasoning.depends")}
          </p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
