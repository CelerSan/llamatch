import { apiRequest } from "./client.ts";

/** Who sees a model in the picker: everyone, administrators only, or nobody (hidden: the
 * conversations already using it keep working). */
export type Visibility = "all" | "admins" | "hidden";

/** The provider's API: OpenAI-compatible (most servers), or Anthropic's / Google's own. */
export type ProviderType = "openai_compatible" | "anthropic" | "google";

/** The API types; their names: admin:providers.types.<type>. */
export const PROVIDER_TYPES: ProviderType[] = ["openai_compatible", "anthropic", "google"];

export interface Provider {
  id: number;
  name: string;
  type: ProviderType;
  base_url: string;
  enabled: boolean;
  has_api_key: boolean;
  api_key_last4: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProviderInput {
  name: string;
  type: ProviderType;
  base_url: string;
  enabled: boolean;
  /** Omitted: unchanged; null: removed; text: replaced. */
  api_key?: string | null;
}

export interface ConnectionTest {
  ok: boolean;
  duration_ms: number;
  model_count: number;
  error: string | null;
}

export interface ProviderModel {
  id: string;
  owned_by: string | null;
  visibility: Visibility;
  /** Added by hand: the server does not list it. */
  manual: boolean;
}

const BASE = "/admin/providers";

export const PROVIDERS_KEY = ["admin", "providers"];
export const listProviders = () => apiRequest<Provider[]>(BASE);

export const createProvider = (input: ProviderInput) =>
  apiRequest<Provider>(BASE, { method: "POST", json: input });

export const updateProvider = (id: number, input: Partial<ProviderInput>) =>
  apiRequest<Provider>(`${BASE}/${id}`, { method: "PATCH", json: input });

export const deleteProvider = (id: number) =>
  apiRequest<void>(`${BASE}/${id}`, { method: "DELETE" });

export const testProvider = (id: number) =>
  apiRequest<ConnectionTest>(`${BASE}/${id}/test`, { method: "POST" });

export const listProviderModels = (id: number) =>
  apiRequest<ProviderModel[]>(`${BASE}/${id}/models`);

export const setModelVisibility = (id: number, modelId: string, visibility: Visibility) =>
  apiRequest<void>(`${BASE}/${id}/model-access`, {
    method: "PUT",
    json: { model_id: modelId, visibility },
  });

/** Default addresses of common OpenAI-compatible servers and services. */
/** Where a provider runs: shown as groups in the list and in the « add » window. */
export type ProviderKind = "local" | "cloud" | "custom";

export interface Preset {
  label: string;
  name: string;
  url: string;
  type: ProviderType;
  kind: ProviderKind;
  /** Its description: admin:providers.presets.<id>. */
  id: string;
  /** Where to create a key (cloud services). */
  keyUrl?: string;
}

export const PRESETS: Preset[] = [
  { label: "llama.cpp (llama-server)", name: "llama.cpp", url: "http://localhost:8080/v1", type: "openai_compatible", kind: "local", id: "llamacpp" },
  { label: "Ollama", name: "Ollama", url: "http://localhost:11434/v1", type: "openai_compatible", kind: "local", id: "ollama" },
  { label: "LM Studio", name: "LM Studio", url: "http://localhost:1234/v1", type: "openai_compatible", kind: "local", id: "lmstudio" },
  { label: "vLLM", name: "vLLM", url: "http://localhost:8000/v1", type: "openai_compatible", kind: "local", id: "vllm" },
  { label: "OpenAI", name: "OpenAI", url: "https://api.openai.com/v1", type: "openai_compatible", kind: "cloud", id: "openai", keyUrl: "https://platform.openai.com/api-keys" },
  { label: "Anthropic (Claude)", name: "Anthropic", url: "https://api.anthropic.com/v1", type: "anthropic", kind: "cloud", id: "anthropic", keyUrl: "https://console.anthropic.com/settings/keys" },
  { label: "Google Gemini", name: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta", type: "google", kind: "cloud", id: "google", keyUrl: "https://aistudio.google.com/apikey" },
  { label: "Mistral", name: "Mistral", url: "https://api.mistral.ai/v1", type: "openai_compatible", kind: "cloud", id: "mistral", keyUrl: "https://console.mistral.ai/api-keys" },
  { label: "OpenRouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", type: "openai_compatible", kind: "cloud", id: "openrouter", keyUrl: "https://openrouter.ai/keys" },
  { label: "Groq", name: "Groq", url: "https://api.groq.com/openai/v1", type: "openai_compatible", kind: "cloud", id: "groq", keyUrl: "https://console.groq.com/keys" },
  { label: "", name: "", url: "", type: "openai_compatible", kind: "custom", id: "custom" },
];

/** Local server, cloud service or other, guessed from the type and the address. */
export function kindOf(provider: Pick<Provider, "type" | "base_url">): ProviderKind {
  if (provider.type !== "openai_compatible") return "cloud";
  let host = "";
  try {
    host = new URL(provider.base_url).hostname;
  } catch {
    return "custom";
  }
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)|\.local$/.test(host)) {
    return "local";
  }
  return PRESETS.some((p) => p.kind === "cloud" && p.url && new URL(p.url).hostname === host)
    ? "cloud"
    : "custom";
}

/** Two letters standing for a provider (« Ll » for llama.cpp, « An » for Anthropic). */
export function initialsOf(name: string): string {
  const letters = name.replace(/[^\p{L}\p{N}]/gu, "");
  return (letters.slice(0, 1).toUpperCase() + letters.slice(1, 2).toLowerCase()) || "?";
}

export const setAllModelsVisibility = (id: number, action: "show" | "hide") =>
  apiRequest<ProviderModel[]>(`${BASE}/${id}/model-access/all`, { method: "PUT", json: { action } });

export const addManualModel = (id: number, model_id: string) =>
  apiRequest<string[]>(`${BASE}/${id}/manual-models`, { method: "POST", json: { model_id } });

export const removeManualModel = (id: number, model_id: string) =>
  apiRequest<void>(`${BASE}/${id}/manual-models?model_id=${encodeURIComponent(model_id)}`, {
    method: "DELETE",
  });
