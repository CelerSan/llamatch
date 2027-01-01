import { apiRequest } from "./client.ts";

/** A model that turns documents into vectors, on this machine. */
export interface EmbeddingModel {
  name: string;
  /** Bytes; null: a model of the image that is not in the list. */
  size: number | null;
  languages: "multi" | "en" | null;
  license: string | null;
  /** Its page on Hugging Face. */
  page: string | null;
  installed: boolean;
  /** Put in the image when it was built: cannot be removed. */
  included: boolean;
  downloading: boolean;
  /** 0 to 1. */
  progress: number;
  error: string | null;
  /** How many workspaces use it. */
  workspaces: number;
}

/** A server that computes them (OpenAI-compatible POST /v1/embeddings). */
export interface EmbeddingServer {
  id: number;
  name: string;
  base_url: string;
  model: string;
  api_key_last4: string | null;
  workspaces: number;
}

export interface Embeddings {
  /** false: this image has no local engine (EMBEDDING_MODEL=none). */
  can_run: boolean;
  models: EmbeddingModel[];
  servers: EmbeddingServer[];
}

export interface EmbeddingServerInput {
  name: string;
  base_url: string;
  model: string;
  /** Absent: keep the saved key; "": remove it; else the new key. */
  api_key?: string;
}

export const embeddingsKey = ["admin", "embeddings"] as const;

const path = "/admin/embeddings";
const modelPath = (name: string) => `${path}/models/${encodeURIComponent(name)}`;

export const getEmbeddings = () => apiRequest<Embeddings>(path);

export const downloadModel = (name: string) =>
  apiRequest<void>(`${modelPath(name)}/download`, { method: "POST" });

export const stopDownload = (name: string) =>
  apiRequest<void>(`${modelPath(name)}/download`, { method: "DELETE" });

export const removeModel = (name: string) => apiRequest<void>(modelPath(name), { method: "DELETE" });

export const addServer = (server: EmbeddingServerInput) =>
  apiRequest<EmbeddingServer>(`${path}/servers`, { method: "POST", json: server });

export const changeServer = (id: number, server: Omit<EmbeddingServerInput, "model">) =>
  apiRequest<EmbeddingServer>(`${path}/servers/${id}`, { method: "PATCH", json: server });

export const removeServer = (id: number) =>
  apiRequest<void>(`${path}/servers/${id}`, { method: "DELETE" });
