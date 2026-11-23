import { apiRequest, errorFromResponse, languageHeader, unreachable } from "./client.ts";

/** The speech server (OpenAI-compatible), as the administration page shows it. */
export interface TTSSettings {
  enabled: boolean;
  /** e.g. http://localhost:5000/v1 */
  base_url: string;
  /** Last 4 characters of the saved key (null: no key). */
  api_key_last4: string | null;
  model: string;
  voice: string;
  speed: number;
}

export interface TTSSettingsUpdate extends Omit<TTSSettings, "api_key_last4"> {
  /** Absent: keep the saved key; "": remove it; else the new key. */
  api_key?: string;
}

export function getTTSStatus(): Promise<{ enabled: boolean }> {
  return apiRequest("/tts");
}

/** Audio of `text` read aloud (the server's speech API, OpenAI-compatible). */
export async function speak(text: string, signal?: AbortSignal): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch("/api/tts", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "audio/*, application/json", ...languageHeader() },
      body: JSON.stringify({ text }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw unreachable();
  }
  if (!response.ok) throw await errorFromResponse(response);
  return response.blob();
}

export function getTTSSettings(): Promise<TTSSettings> {
  return apiRequest("/admin/tts");
}

export function setTTSSettings(settings: TTSSettingsUpdate): Promise<TTSSettings> {
  return apiRequest("/admin/tts", { method: "PUT", json: settings });
}
