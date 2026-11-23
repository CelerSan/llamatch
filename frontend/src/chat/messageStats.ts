import i18n from "../i18n/index.ts";
import { formatNumber } from "../i18n/format.ts";
import type { Message } from "../api/conversations.ts";

const decimal = (value: number) => formatNumber(value, { maximumFractionDigits: 2 });
const integer = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
const tokensText = (tokens: number) =>
  i18n.t("common:units.tokens", { count: tokens, formatted: integer(tokens) });

function num(meta: Record<string, unknown>, key: string): number | null {
  const value = meta[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formatSeconds(ms: number): string {
  const value = formatNumber(ms / 1000, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  return i18n.t("common:units.seconds", { value });
}

export type Stat = { kind: "tokens" | "time" | "speed"; text: string; label: string };

/** How the model read the user's message: tokens sent, delay before the first word, reading
 * speed. Measured on the answer that follows it. */
export function readingStats(answer: Message | undefined): Stat[] {
  if (!answer) return [];
  const meta = answer.metadata;
  const tokens = num(meta, "prompt_tokens");
  const firstToken = num(meta, "first_token_ms");
  const stats: Stat[] = [];
  if (tokens !== null)
    stats.push({ kind: "tokens", text: tokensText(tokens), label: i18n.t("chat:stats.tokens_sent") });
  if (firstToken !== null)
    stats.push({ kind: "time", text: formatSeconds(firstToken), label: i18n.t("chat:stats.first_word") });
  if (tokens !== null && firstToken)
    stats.push({
      kind: "speed",
      text: i18n.t("common:units.read_speed", { value: decimal(tokens / (firstToken / 1000)) }),
      label: i18n.t("chat:stats.read_speed"),
    });
  return stats;
}

/** How the model wrote its answer: tokens written, writing time, writing speed. */
export function writingStats(answer: Message): Stat[] {
  const meta = answer.metadata;
  const tokens = num(meta, "completion_tokens");
  const total = num(meta, "duration_ms");
  const firstToken = num(meta, "first_token_ms") ?? 0;
  const speed = num(meta, "tokens_per_second");
  const stats: Stat[] = [];
  if (tokens !== null)
    stats.push({ kind: "tokens", text: tokensText(tokens), label: i18n.t("chat:stats.tokens_written") });
  if (total !== null)
    stats.push({ kind: "time", text: formatSeconds(Math.max(total - firstToken, 0)), label: i18n.t("chat:stats.write_time") });
  if (speed !== null)
    stats.push({
      kind: "speed",
      text: i18n.t("common:units.tokens_per_second", { value: decimal(speed) }),
      label: i18n.t("chat:stats.write_speed"),
    });
  return stats;
}

/** "Qwen3.6-35B-A3B" → { name: "Qwen3.6", size: "35B-A3B" }; models without a size suffix
 * keep their full name. */
export function splitModelName(model: string): { name: string; size: string | null } {
  const match = /^(.+?)-(\d+(?:\.\d+)?[BMbm](?:-A\d+(?:\.\d+)?[Bb])?)(?=$|[-_.:])/.exec(model);
  if (!match) return { name: model, size: null };
  return { name: match[1], size: match[2].toUpperCase() };
}
