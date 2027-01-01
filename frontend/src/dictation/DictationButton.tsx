import { LoaderCircle, Mic, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import IconButton from "../components/ui/IconButton.tsx";
import type { DictationState } from "./useDictation.ts";

/** The microphone of the input: a click starts the dictation, another one ends it. */
export default function DictationButton({
  state,
  disabled,
  onStart,
  onStop,
}: {
  state: DictationState;
  disabled: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const { t } = useTranslation("chat");
  const common = { className: "rounded-full!" } as const;
  if (state === "recording") {
    return (
      <IconButton
        {...common}
        className="rounded-full! bg-danger-soft text-danger hover:text-danger"
        label={t("dictation.stop")}
        icon={<Square size={14} aria-hidden fill="currentColor" />}
        onClick={onStop}
      />
    );
  }
  if (state === "idle") {
    return (
      <IconButton
        {...common}
        label={t("dictation.start")}
        icon={<Mic size={18} aria-hidden />}
        disabled={disabled}
        onClick={onStart}
      />
    );
  }
  return (
    <IconButton
      {...common}
      label={t(`dictation.${state}`)}
      icon={<LoaderCircle size={18} aria-hidden className="animate-spin" />}
      disabled
    />
  );
}
