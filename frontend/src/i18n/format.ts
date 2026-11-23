/** Dates, times and numbers in the format of the current language (step 33e): never a
 * locale written in the code. Formatters are cached per language and options. */
import { currentLanguage } from "./index.ts";

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat>(
  kind: string,
  options: object,
  make: (language: string) => T,
): T {
  const language = currentLanguage();
  const key = `${kind}|${language}|${JSON.stringify(options)}`;
  let found = cache.get(key) as T | undefined;
  if (!found) {
    found = make(language);
    cache.set(key, found);
  }
  return found;
}

export function formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
  return cached("n", options, (language) => new Intl.NumberFormat(language, options)).format(value);
}

export function formatDate(
  value: Date | string | number,
  options: Intl.DateTimeFormatOptions = { dateStyle: "short", timeStyle: "short" },
): string {
  const date = value instanceof Date ? value : new Date(value);
  return cached("d", options, (language) => new Intl.DateTimeFormat(language, options)).format(date);
}

/** Text comparison for searches and sorting, in the current language. */
export function lower(text: string): string {
  return text.toLocaleLowerCase(currentLanguage());
}
