import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import IconButton from "../components/ui/IconButton.tsx";

type VariantNavProps = {
  position: number; // 1-based
  ids: number[];
  onSelect: (messageId: number) => void;
  disabled?: boolean;
};

/** "‹ 2/3 ›": moves between the variants of a message (regenerated answers, edited questions).
 * Shown only when there are several. */
export default function VariantNav({ position, ids, onSelect, disabled = false }: VariantNavProps) {
  const { t } = useTranslation("chat");
  if (ids.length < 2) return null;
  const previous = ids[position - 2];
  const next = ids[position];
  return (
    <div className="flex items-center text-xs text-fg-muted" role="group" aria-label={t("variants.label")}>
      <IconButton
        label={t("variants.previous")}
        icon={<ChevronLeft size={16} aria-hidden />}
        size="sm"
        disabled={disabled || previous === undefined}
        onClick={() => previous !== undefined && onSelect(previous)}
      />
      <span className="min-w-8 text-center tabular-nums" aria-live="polite">
        <span aria-hidden>
          {position}/{ids.length}
        </span>
        <span className="sr-only">
          {t("variants.position", { position, count: ids.length })}
        </span>
      </span>
      <IconButton
        label={t("variants.next")}
        icon={<ChevronRight size={16} aria-hidden />}
        size="sm"
        disabled={disabled || next === undefined}
        onClick={() => next !== undefined && onSelect(next)}
      />
    </div>
  );
}
