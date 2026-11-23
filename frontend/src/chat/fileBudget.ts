import i18n from "../i18n/index.ts";
import { formatNumber } from "../i18n/format.ts";
import { estimateVideo, type VideoCost } from "../api/chat.ts";

/** Same rule as the server (backend/llamatch/attached_files.py): the files of a message may
 * use the model's context minus the room kept for the answer. */
const DEFAULT_ANSWER_RESERVE = 4096;

export function filesBudget(contextLength: number | null | undefined): number | null {
  if (!contextLength) return null;
  return Math.max(0, contextLength - Math.min(DEFAULT_ANSWER_RESERVE, Math.floor(contextLength / 4)));
}

/** "1 234 tokens" in the current language. */
export const formatTokens = (tokens: number) =>
  i18n.t("common:units.tokens", { count: tokens, formatted: formatNumber(tokens) });

/** Warning shown in the input when the attached text is too long for the model. */
export function filesWarning(tokens: number, contextLength: number | null | undefined) {
  const budget = filesBudget(contextLength);
  if (budget === null || tokens <= budget) return null;
  return i18n.t("chat:budget.files", { tokens: formatTokens(tokens), context: formatTokens(contextLength ?? 0) });
}

/** What the input knows of the chosen model to warn about long videos (step 29f). */
export type VideoModel = {
  model_id: string;
  supports_video: boolean;
  context_length: number | null;
  video_cost?: VideoCost | null;
} | null;

/** Warning for videos sent as themselves (MP4, to a model that reads videos) that may not fit
 * the model's context, with the cost measured on its server. */
export function nativeVideoWarning(
  videos: { mime_type: string; duration?: number | null; width?: number | null; height?: number | null }[],
  otherTokens: number,
  model: VideoModel,
): string | null {
  const native = videos.filter((v) => v.mime_type === "video/mp4");
  if (!model?.supports_video || !native.length) return null;
  if (!model.video_cost) {
    return i18n.t("chat:budget.video_unmeasured", { model: model.model_id });
  }
  const cost = model.video_cost;
  const tokens = native.reduce((sum, v) => sum + (estimateVideo(cost, v) ?? 0), 0);
  const budget = filesBudget(model.context_length);
  if (budget === null || tokens + otherTokens <= budget) return null;
  return i18n.t("chat:budget.video_too_long", {
    tokens: formatTokens(tokens),
    model: model.model_id,
    context: formatTokens(model.context_length ?? 0),
  });
}
