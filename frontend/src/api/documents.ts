import { DOCUMENT_TYPES, readAsDataUrl, TEXT_EXTENSIONS } from "./attachments.ts";
import { apiRequest } from "./client.ts";

/** A file or a web page of a workspace (step 44), read by the server in the background. */
export interface WorkspaceDocument {
  /** Public id. */
  id: string;
  name: string;
  /** Its place in an imported folder. */
  path: string | null;
  /** Web pages only. */
  url: string | null;
  mime_type: string | null;
  size: number;
  status: "pending" | "done" | "error";
  /** With "done": why the last refresh of the page failed. */
  error: string | null;
  chars: number;
  /** It is cut into (step 45); 0 when the workspace does not index its documents. */
  passages: number;
  /** Those done so far. */
  indexed: number;
  created_at: string;
  updated_at: string;
}

const OFFICE_EXTENSIONS = [".pdf", ".docx", ".pptx"];
/** What the server can read, by extension (it checks the content itself). */
export const READABLE_EXTENSIONS = [...OFFICE_EXTENSIONS, ...TEXT_EXTENSIONS];
export const DOCUMENT_ACCEPT = [...DOCUMENT_TYPES, ...READABLE_EXTENSIONS].join(",");

export const documentsKey = (workspaceId: string) => ["documents", workspaceId] as const;

/** Newest first. */
export const listDocuments = (workspaceId: string) =>
  apiRequest<WorkspaceDocument[]>(`/workspaces/${workspaceId}/documents`);

/** 409: the workspace already has this very content. */
export const uploadDocument = async (workspaceId: string, file: File) =>
  apiRequest<WorkspaceDocument>(`/workspaces/${workspaceId}/documents`, {
    method: "POST",
    json: {
      filename: file.name,
      data_base64: await readAsDataUrl(file),
      path: file.webkitRelativePath || null,
    },
  });

export const addPage = (workspaceId: string, url: string) =>
  apiRequest<WorkspaceDocument>(`/workspaces/${workspaceId}/documents/page`, {
    method: "POST",
    json: { url },
  });

/** `around`: a place that must be in the part given, when the text is very long. */
export const getDocumentText = (id: string, around = 0) =>
  apiRequest<{ text: string; truncated: boolean; start: number }>(
    `/documents/${id}/text?around=${around}`,
  );

export const refreshPage = (id: string) =>
  apiRequest<WorkspaceDocument>(`/documents/${id}/refresh`, { method: "POST" });

export const deleteDocument = (id: string) =>
  apiRequest<void>(`/documents/${id}`, { method: "DELETE" });

/** An embedding server did not answer: indexes again a document already read. */
export const retryIndexing = (id: string) =>
  apiRequest<WorkspaceDocument>(`/documents/${id}/retry`, { method: "POST" });

/** How the documents of a workspace are cut and indexed (step 45). */
export interface IndexSettings {
  engine: "local" | "provider" | "api" | "none";
  provider_id: number | null;
  /** A server of Administration > Embeddings. */
  server_id: number | null;
  /** With "local": null for the model of the image. */
  model: string | null;
  /** Characters. */
  chunk_size: number;
  chunk_overlap: number;
  /** Search (step 46): most passages returned, and the lowest score kept (0 to 1). */
  results: number;
  min_score: number;
  /** In conversations (step 48): searched for every question, or when the model asks. */
  use: "auto" | "tool";
  /** The embedding model put in the image, if any. */
  local_model: string | null;
  /** Added by an administrator (Administration > Embeddings). */
  local_models: string[];
  servers: { id: number; name: string; model: string }[];
}

export type IndexSettingsInput = Omit<IndexSettings, "local_model" | "local_models" | "servers">;

/** An embedding model is chosen: documents are indexed, so they can be searched. */
export const isIndexing = ({ engine, model, local_model }: IndexSettings) =>
  engine !== "none" && !(engine === "local" && !model && !local_model);

export const indexSettingsKey = (workspaceId: string) => ["index-settings", workspaceId] as const;

export const getIndexSettings = (workspaceId: string) =>
  apiRequest<IndexSettings>(`/workspaces/${workspaceId}/documents/settings`);

/** The server tries the model first; every document is indexed again when something changes. */
export const saveIndexSettings = (
  workspaceId: string,
  settings: IndexSettingsInput,
) =>
  apiRequest<IndexSettings>(`/workspaces/${workspaceId}/documents/settings`, {
    method: "PUT",
    json: settings,
  });

/** A passage found by the search (step 46). */
export interface FoundPassage {
  document_id: string;
  name: string;
  url: string | null;
  page: number | null;
  heading: string;
  text: string;
  /** Its place in the text of the document (in characters, not in UTF-16 units). */
  start: number;
  /** 0 to 1. */
  score: number;
}

export const searchDocuments = (workspaceId: string, question: string) =>
  apiRequest<FoundPassage[]>(`/workspaces/${workspaceId}/documents/search`, {
    method: "POST",
    json: { question },
  });
