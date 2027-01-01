import { readAsDataUrl } from "./attachments.ts";
import { apiRequest } from "./client.ts";

/** Dictation (step 65): whether the server can transcribe, and the user's choice to send the
 * message at once (« Mon compte », saved with the preferences). */
export interface DictationStatus {
  enabled: boolean;
  auto_send: boolean;
}

export const dictationKey = ["stt"] as const;

export const getDictation = () => apiRequest<DictationStatus>("/stt");

/** The text of a recording ("" : nothing was said). */
export async function transcribe(recording: Blob): Promise<string> {
  const data = await readAsDataUrl(recording);
  return (await apiRequest<{ text: string }>("/stt", { method: "POST", json: { data_base64: data } })).text;
}
