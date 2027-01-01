import type { Theme } from "../theme/theme.ts";
import { apiRequest } from "./client.ts";

export interface Preferences {
  theme: Theme;
  /** "auto" (the browser's language) or a language code (step 33e). */
  language: string;
  /** Send a dictated message as soon as it is transcribed (step 65). */
  dictation_send: boolean;
}

export const getPreferences = () => apiRequest<Preferences>("/preferences");

export const savePreferences = (preferences: Partial<Preferences>) =>
  apiRequest<Preferences>("/preferences", { method: "PUT", json: preferences });
