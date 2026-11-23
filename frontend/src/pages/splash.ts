/** Welcome-screen "splash texts": a short line picked at random each time the page opens,
 * from a pool that depends on the time of day, the day of the week and a few dates.
 * `{{name}}` is replaced by the user's first name (lines using it are skipped without a name).
 * The lines live in the language files (step 33e). */
import i18n from "../i18n/index.ts";

export type Slot = "night" | "morning" | "noon" | "afternoon" | "evening";

type Lines = string[];

/** The lines of the current language (locales/<code>/splash.json), raw: {{name}} is filled
 * in below. A language may give any number of lines, and its own special dates. */
function lines(key: string): Lines {
  const found = i18n.t(`splash:${key}`, { returnObjects: true, skipInterpolation: true, defaultValue: [] });
  return Array.isArray(found) ? found.filter((line): line is string => typeof line === "string") : [];
}

export function slotOf(hour: number): Slot {
  if (hour < 5) return "night";
  if (hour < 11) return "morning";
  if (hour < 14) return "noon";
  if (hour < 18) return "afternoon";
  if (hour < 22) return "evening";
  return "night";
}

const NAME = "{{name}}";

function usable(pool: Lines, name: string) {
  return pool.filter((line) => name || !line.includes(NAME));
}

/** Every line that may be shown at `date` (special dates first). */
export function splashPool(date: Date, name: string) {
  const special = usable(lines(`dates.${date.getMonth() + 1}-${date.getDate()}`), name);
  const usual = usable(
    [
      ...lines("anytime"),
      ...lines(`slots.${slotOf(date.getHours())}`),
      ...lines(`weekdays.${date.getDay()}`),
    ],
    name,
  );
  return { special, usual };
}

/** Picks the line to show. A special date wins half of the time. `random` returns [0, 1). */
export function pickSplash(date: Date, name: string, random: () => number = Math.random) {
  const { special, usual } = splashPool(date, name.trim());
  const pool = special.length && random() < 0.5 ? special : usual;
  const line = pool[Math.floor(random() * pool.length)] ?? usual[0] ?? "";
  return line.replaceAll(NAME, name.trim());
}
