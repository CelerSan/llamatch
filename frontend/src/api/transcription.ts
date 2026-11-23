import { apiRequest } from "./client.ts";
import type { TranscriptionEngine } from "./modelSettings.ts";

/** Machine-wide transcription of audio recordings (Administration > Audio et vidéo). */
export interface TranscriptionSettings {
  engine: TranscriptionEngine;
  /** One of `local_models` ("" : the first one). */
  local_model: string;
  /** Whisper models put in Llamatch when it was built (WHISPER_MODEL); empty: none. */
  local_models: string[];
  /** ISO code ("fr"), "" = detect it. */
  language: string;
  api_base_url: string;
  api_key_last4: string | null;
  api_model: string;
}

export interface TranscriptionUpdate
  extends Omit<TranscriptionSettings, "local_models" | "api_key_last4"> {
  /** Absent: keep the saved key; "": remove it; else the new key. */
  api_key?: string;
}

export const getTranscription = () => apiRequest<TranscriptionSettings>("/admin/transcription");

export const setTranscription = (settings: TranscriptionUpdate) =>
  apiRequest<TranscriptionSettings>("/admin/transcription", { method: "PUT", json: settings });

export type MediaHistory = "last" | "all";

/** Videos sent with a message: how many still images are kept (1 to 32); and whether older
 * messages send their images, sounds and videos again. */
export interface VideoSettings {
  frames: number;
  media_history: MediaHistory;
}

export const getVideoSettings = () => apiRequest<VideoSettings>("/admin/video");

export const setVideoSettings = (settings: VideoSettings) =>
  apiRequest<VideoSettings>("/admin/video", { method: "PUT", json: settings });
