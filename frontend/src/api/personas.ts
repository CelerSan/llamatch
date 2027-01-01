import { apiRequest } from "./client.ts";
import type { ToolRules } from "./tools.ts";

/** A reusable character built on a model (step 42). Empty settings: those of the model. */
export interface Persona extends ToolRules {
  /** Public id. */
  id: string;
  name: string;
  /** Changes with the picture. */
  avatar_url: string | null;
  /** null: its provider was deleted. */
  provider_id: number | null;
  provider_name: string | null;
  model: string;
  system_prompt: string | null;
  temperature: number | null;
  top_p: number | null;
  max_tokens: number | null;
  /** Offered in this workspace only; null: in all of them. */
  workspace_id: string | null;
  /** Its model can be used now. */
  available: boolean;
  created_at: string;
  updated_at: string;
}

export interface PersonaInput extends ToolRules {
  name: string;
  provider_id: number;
  model: string;
  system_prompt: string | null;
  temperature: number | null;
  top_p: number | null;
  max_tokens: number | null;
  workspace_id: string | null;
}

export const PERSONAS_KEY = ["personas"] as const;
export const AVATAR_ACCEPT = "image/png,image/jpeg,image/webp";

/** By name. */
export const listPersonas = () => apiRequest<Persona[]>("/personas");

export const createPersona = (input: PersonaInput) =>
  apiRequest<Persona>("/personas", { method: "POST", json: input });

export const updatePersona = (id: string, input: PersonaInput) =>
  apiRequest<Persona>(`/personas/${id}`, { method: "PUT", json: input });

export const deletePersona = (id: string) =>
  apiRequest<void>(`/personas/${id}`, { method: "DELETE" });

/** The server crops it to a small square. */
export const savePersonaAvatar = (id: string, dataUrl: string) =>
  apiRequest<Persona>(`/personas/${id}/avatar`, { method: "PUT", json: { data_base64: dataUrl } });

export const deletePersonaAvatar = (id: string) =>
  apiRequest<Persona>(`/personas/${id}/avatar`, { method: "DELETE" });

/** Who wrote an answer (its metadata "persona"): kept even once the persona is deleted. */
export function answerPersona(metadata: Record<string, unknown>): { id: string; name: string } | null {
  const found = metadata.persona as { id?: unknown; name?: unknown } | null | undefined;
  return found && typeof found.id === "string" && typeof found.name === "string"
    ? { id: found.id, name: found.name }
    : null;
}
