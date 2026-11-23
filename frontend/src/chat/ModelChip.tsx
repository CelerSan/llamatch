import { useTranslation } from "react-i18next";
import { Box } from "lucide-react";
import { splitModelName } from "./messageStats.ts";

/** The model that wrote an answer: its name, and its size in a small badge. Hovering shows
 * the full name and the provider. */
export default function ModelChip({
  model,
  providerName,
}: {
  model: string;
  providerName?: string | null;
}) {
  const { t } = useTranslation("chat");
  const { name, size } = splitModelName(model);
  const provider = providerName ?? t("model.deleted_provider");
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md bg-surface-muted px-2 py-1 text-xs text-fg"
      title={`${model} · ${provider}`}
    >
      <Box size={13} aria-hidden className="text-fg-muted" />
      {name}
      {size && (
        <span className="rounded border border-border-strong px-1 text-[0.6875rem] leading-4 text-fg-muted">
          {size}
        </span>
      )}
    </span>
  );
}
