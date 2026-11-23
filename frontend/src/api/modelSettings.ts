import { apiRequest } from "./client.ts";

/** null = the server's own default (nothing is sent). */
export interface DefaultSettings {
  temperature: number | null;
  top_p: number | null;
  max_context: number | null;
  max_tokens: number | null;
  system_prompt: string | null;
  /** Send the model's past reasoning back with the history (null = no). */
  include_reasoning: boolean | null;
  /** What the model reads: null = automatic (what its server announces), true / false =
   * chosen by an administrator. */
  supports_vision: boolean | null;
  supports_video: boolean | null;
  supports_audio: boolean | null;
  /** Audio files sent to this model: null = the machine-wide choice (Administration > Audio et vidéo). */
  transcription: TranscriptionEngine | null;
  /** Images, sounds and videos of older messages: null = the machine-wide choice. */
  media_history: "last" | "all" | null;
  /** Anthropic and Google: reasoning budget in tokens (null: no reasoning asked). */
  thinking_budget: number | null;
  /** Tools (function calling) offered to the model; null = no. OpenAI-compatible only. */
  tools_enabled: boolean | null;
  /** Tools taken away from this model for everyone; null: every tool is attributed. */
  excluded_tools: string[] | null;
}

export type TranscriptionEngine = "local" | "api" | "off";

export interface ModelDefaults extends DefaultSettings {
  provider_id: number;
  model_id: string;
}

export interface PersonalSettings {
  temperature: number | null;
  system_prompt: string | null;
  /** Tools this user takes away from the model (null: none). */
  excluded_tools?: string[] | null;
}

export interface SettingsForModel {
  /** Chosen by administrators for everyone. */
  defaults: DefaultSettings;
  /** The user's own, for their conversations. */
  mine: PersonalSettings;
}

export const listModelDefaults = () => apiRequest<ModelDefaults[]>("/admin/model-settings");

export const saveModelDefaults = (value: ModelDefaults) =>
  apiRequest<ModelDefaults>("/admin/model-settings", { method: "PUT", json: value });

export const getModelSettings = (providerId: number, modelId: string) =>
  apiRequest<SettingsForModel>(
    `/model-settings?provider_id=${providerId}&model_id=${encodeURIComponent(modelId)}`,
  );

export const saveMySettings = (providerId: number, modelId: string, value: PersonalSettings) =>
  apiRequest<SettingsForModel>("/model-settings", {
    method: "PUT",
    json: { provider_id: providerId, model_id: modelId, ...value },
  });

export const modelSettingsKey = (providerId: number, modelId: string) =>
  ["model-settings", providerId, modelId] as const;

/** "0,7" or "0.7" → 0.7; empty → null; anything else → NaN (refused by the form). */
export function parseNumber(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return null;
  return /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** Result of « Mesurer le coût des vidéos » (step 29f). */
export interface VideoCostResult {
  per_pixel: number;
  per_second: number;
  measured_at: string;
  max_tokens: number | null;
  ten_seconds_720p: number;
  ten_seconds_480p: number;
}

/** Sends two short test videos to the model and keeps what they cost it (can take minutes). */
export const measureVideoCost = (provider_id: number, model_id: string) =>
  apiRequest<VideoCostResult>("/admin/model-settings/video-cost", {
    method: "POST",
    json: { provider_id, model_id },
  });
