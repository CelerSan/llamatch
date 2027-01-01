import { ToggleGroup } from "radix-ui";
import { useTranslation } from "react-i18next";
import { ICON_NAMES } from "./icons.ts";
import WorkspaceIcon from "./WorkspaceIcon.tsx";

/** The icon of a workspace, chosen in a small grid (arrows move, Space or Enter picks). */
export default function IconPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (icon: string) => void;
}) {
  const { t } = useTranslation("workspaces");
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-fg">{t("fields.icon")}</p>
      <ToggleGroup.Root
        type="single"
        aria-label={t("fields.icon")}
        value={value}
        // Clicking the chosen icon again would empty the value: keep it.
        onValueChange={(next) => next && onChange(next)}
        className="flex flex-wrap gap-1"
      >
        {ICON_NAMES.map((name) => (
          <ToggleGroup.Item
            key={name}
            value={name}
            aria-label={t(`icons.${name}`)}
            title={t(`icons.${name}`)}
            className="inline-flex size-9 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg aria-checked:bg-accent-soft aria-checked:text-accent-strong"
          >
            <WorkspaceIcon name={name} size={18} />
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </div>
  );
}
