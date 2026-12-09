import { useTranslation } from "react-i18next";
import { Pause, Play, RotateCcw, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import Button from "../components/ui/Button.tsx";
import IconButton from "../components/ui/IconButton.tsx";

function clock(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** The timer of a recipe step (step 39a): start, pause, start again; says when it is done. */
export default function StepTimer({ minutes }: { minutes: number }) {
  const { t } = useTranslation("chat");
  const total = Math.round(minutes * 60);
  const [left, setLeft] = useState(total);
  // Date.now() when it will ring (null: not running): right even if the tab slept.
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (endsAt === null) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setLeft(remaining);
      if (remaining === 0) setEndsAt(null);
    }, 250);
    return () => window.clearInterval(timer);
  }, [endsAt]);

  const running = endsAt !== null;
  if (!started)
    return (
      <Button
        variant="ghost"
        size="sm"
        icon={<Timer size={16} aria-hidden />}
        onClick={() => {
          setStarted(true);
          setEndsAt(Date.now() + total * 1000);
        }}
      >
        {t("card.timer_start", { count: minutes })}
      </Button>
    );
  return (
    <span className="inline-flex items-center gap-1">
      <span
        role="timer"
        aria-live="off"
        className="font-mono text-sm tabular-nums text-fg"
      >
        {clock(left)}
      </span>
      {left === 0 ? (
        <span role="status" className="text-sm font-medium text-success">
          {t("card.timer_done")}
        </span>
      ) : (
        <IconButton
          size="sm"
          label={running ? t("card.timer_pause") : t("card.timer_resume")}
          icon={
            running ? (
              <Pause size={16} aria-hidden />
            ) : (
              <Play size={16} aria-hidden />
            )
          }
          onClick={() => setEndsAt(running ? null : Date.now() + left * 1000)}
        />
      )}
      <IconButton
        size="sm"
        label={t("card.timer_reset")}
        icon={<RotateCcw size={16} aria-hidden />}
        onClick={() => {
          setEndsAt(null);
          setLeft(total);
          setStarted(false);
        }}
      />
    </span>
  );
}
