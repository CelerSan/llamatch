import type { ConversationSummary } from "../api/conversations.ts";
import i18n from "../i18n/index.ts";

export type DateGroup = { label: string; conversations: ConversationSummary[] };

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Conversations (most recent first) grouped by their last activity, in local time, after the
 * pinned ones: Épinglées, Aujourd'hui, Hier, 7 derniers jours, Plus ancien. Empty groups are left out. */
export function groupByDate(conversations: ConversationSummary[], now = new Date()): DateGroup[] {
  const today = startOfDay(now);
  const groups: DateGroup[] = [
    { label: i18n.t("layout:dates.pinned"), conversations: [] },
    { label: i18n.t("layout:dates.today"), conversations: [] },
    { label: i18n.t("layout:dates.yesterday"), conversations: [] },
    { label: i18n.t("layout:dates.week"), conversations: [] },
    { label: i18n.t("layout:dates.older"), conversations: [] },
  ];
  for (const conversation of conversations) {
    const day = startOfDay(new Date(conversation.updated_at));
    const index = conversation.pinned ? 0 : day >= today ? 1 : day >= today - DAY ? 2 : day >= today - 7 * DAY ? 3 : 4;
    groups[index].conversations.push(conversation);
  }
  return groups.filter((group) => group.conversations.length > 0);
}
