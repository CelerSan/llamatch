import i18n from "../i18n/index.ts";
import { formatNumber } from "../i18n/format.ts";

/** "0,4 s", "2,4 s", "12 s", "1 min 05 s". */
export function formatDuration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) {
    const value = formatNumber(seconds, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
    return i18n.t("common:units.seconds", { value });
  }
  const whole = Math.round(seconds);
  if (whole < 60) return i18n.t("common:units.seconds", { value: whole });
  return i18n.t("common:units.minutes_seconds", {
    minutes: Math.floor(whole / 60),
    seconds: String(whole % 60).padStart(2, "0"),
  });
}
