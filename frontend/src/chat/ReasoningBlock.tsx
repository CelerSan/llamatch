import { useTranslation } from "react-i18next";
import { Lightbulb } from "lucide-react";
import { useEffect, useState } from "react";
import CollapsibleBlock from "../components/ui/CollapsibleBlock.tsx";
import { formatDuration } from "./reasoningDuration.ts";

type ReasoningBlockProps = {
  reasoning: string;
  /** The model is still thinking (reasoning arrives, no answer yet). */
  thinking: boolean;
  /** Measured by the backend once the answer is over. */
  durationMs?: number | null;
};

/** Live counter of the thinking time (seconds since the block appeared). */
function useElapsed(running: boolean) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now - start;
}

/**
 * The model's reasoning, apart from its answer. Open while the model thinks, then folded
 * away with its duration ("Réflexion (12 s)"). Once the user opens or closes it, their choice
 * is kept.
 */
export default function ReasoningBlock({ reasoning, thinking, durationMs }: ReasoningBlockProps) {
  const { t } = useTranslation("chat");
  const [chosen, setChosen] = useState<boolean | null>(null);
  const elapsed = useElapsed(thinking);
  const title = thinking
    ? t("reasoning.running", { seconds: Math.floor(elapsed / 1000) })
    : durationMs != null
      ? t("reasoning.done", { duration: formatDuration(durationMs) })
      : t("reasoning.title");
  return (
    <CollapsibleBlock
      title={title}
      icon={<Lightbulb size={16} aria-hidden />}
      busy={thinking}
      open={chosen ?? thinking}
      onOpenChange={setChosen}
    >
      <div className="text-[0.9375rem] leading-7 whitespace-pre-wrap">{reasoning}</div>
    </CollapsibleBlock>
  );
}
