import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";

const BARS = 16;
const REFRESH = 100; // ms
const GAIN = 5; // a normal voice fills about half of the meter

/** Shown while dictating: the time, the sound level (is the microphone hearing me?) and a
 * button to give up. */
export default function DictationBar({ stream, onCancel }: { stream: MediaStream; onCancel: () => void }) {
  const { t } = useTranslation("chat");
  const [level, setLevel] = useState(0); // 0 to 1
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const began = Date.now();
    const meter = openMeter(stream);
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - began) / 1000));
      setLevel(meter.read());
    }, REFRESH);
    return () => {
      clearInterval(timer);
      meter.close();
    };
  }, [stream]);

  const lit = Math.round(level * BARS);
  return (
    <div className="mx-1 mb-1 flex items-center gap-3 rounded-lg bg-surface-muted py-1 pr-1 pl-3 text-sm text-fg">
      <span role="status">{t("dictation.recording")}</span>
      <span className="text-fg-muted tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
      <div
        role="meter"
        aria-label={t("dictation.level")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(level * 100)}
        className="flex h-4 min-w-0 flex-1 items-center gap-0.5"
      >
        {Array.from({ length: BARS }, (_, index) => (
          <span
            key={index}
            className={cn("h-full max-w-1.5 flex-1 rounded-full", index < lit ? "bg-accent" : "bg-border")}
          />
        ))}
      </div>
      <IconButton
        label={t("dictation.cancel")}
        icon={<X size={16} aria-hidden />}
        size="sm"
        onClick={onCancel}
      />
    </div>
  );
}

/** Reads how loud `stream` is, from 0 to 1 (0 where the browser cannot tell). */
function openMeter(stream: MediaStream) {
  if (typeof AudioContext === "undefined") return { read: () => 0, close: () => undefined };
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(analyser);
  analyser.fftSize = 8192; // ≈ 170 ms, more than REFRESH: no short sound is missed
  void context.resume(); // some browsers create it paused
  const samples = new Float32Array(analyser.fftSize);
  return {
    read: () => {
      analyser.getFloatTimeDomainData(samples);
      const loudness = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      return Math.min(1, loudness * GAIN);
    },
    close: () => void context.close(),
  };
}
