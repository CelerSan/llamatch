import type { Attachment } from "./attachments.ts";
import { apiRequest } from "./client.ts";
import { downloadFile } from "./download.ts";

export type MessageRole = "system" | "user" | "assistant";
export type MessageStatus = "complete" | "streaming" | "interrupted" | "error";

export interface ConversationSummary {
  /** Public id (step 33a): 12 letters and digits, never the internal number. */
  id: string;
  title: string;
  /** Public id of its workspace (step 41; absent from older servers). */
  workspace_id?: string;
  /** Kept at the top of its workspace's list (step 69; absent from older servers). */
  pinned?: boolean;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: number;
  parent_id: number | null;
  role: MessageRole;
  content: string;
  reasoning: string | null;
  provider_id: number | null;
  /** null when the provider was deleted. */
  provider_name: string | null;
  model: string | null;
  status: MessageStatus;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  sibling_count: number;
  sibling_position: number;
  /** Every variant at this place, oldest first. */
  sibling_ids: number[];
  /** Images sent with the message. */
  attachments: Attachment[];
}

export interface Conversation extends ConversationSummary {
  current_leaf_id: number | null;
  /** Model of the last message sent, offered again when the conversation is reopened. */
  last_provider_id: number | null;
  last_model: string | null;
  /** Persona that answers (step 42; absent from older servers). */
  persona_id?: string | null;
  /** « Outils MCP » switch of the composer (step 32c; absent from older servers). */
  mcp_enabled?: boolean;
  /** « Artefacts » switch of the composer (step 34; absent from older servers: on). */
  artifacts_enabled?: boolean;
  /** « Visuels » switch of the composer (step 36a; absent from older servers: on). */
  visuals_enabled?: boolean;
  /** « Cartes » switch (step 39a). */
  cards_enabled?: boolean;
  /** « Documents » switch (step 48). */
  documents_enabled?: boolean;
  /** « Corriger automatiquement » switch (step 36b; absent from older servers: on). */
  autofix_enabled?: boolean;
  /** Reasoning level of the composer (step 32d): null = automatic. */
  reasoning_level?: "off" | "low" | "medium" | "high" | null;
  /** The branch being shown, from the first message to the last. */
  messages: Message[];
}

/** Most recently active first. */
export const listConversations = () => apiRequest<ConversationSummary[]>("/conversations");

export const getConversation = (id: string) => apiRequest<Conversation>(`/conversations/${id}`);

export const renameConversation = (id: string, title: string) =>
  apiRequest<Conversation>(`/conversations/${id}`, { method: "PATCH", json: { title } });

/** Keeps it at the top of its workspace's list, or not any more. */
export const pinConversation = (id: string, pinned: boolean) =>
  apiRequest<Conversation>(`/conversations/${id}`, { method: "PATCH", json: { pinned } });

/** Puts it in another workspace of the user. */
export const moveConversation = (id: string, workspaceId: string) =>
  apiRequest<Conversation>(`/conversations/${id}`, {
    method: "PATCH",
    json: { workspace_id: workspaceId },
  });

export type ExportFormat = "json" | "md";

/** Downloads the conversation: JSON (every branch) or Markdown (the branch shown).
 * Throws an ApiError when the export is refused. */
export const downloadExport = (id: string, format: ExportFormat): Promise<string> =>
  downloadFile(`/conversations/${id}/export?format=${format}`, `llamatch-conversation.${format}`);

/** Deletes the conversation and all its messages. */
export const deleteConversation = (id: string) =>
  apiRequest<void>(`/conversations/${id}`, { method: "DELETE" });

/** Shows the branch going through `messageId` (its latest continuation). */
export const selectBranch = (conversationId: string, messageId: number) =>
  apiRequest<Conversation>(`/conversations/${conversationId}`, {
    method: "PATCH",
    json: { current_leaf_id: messageId },
  });

export interface TreeNode {
  id: number;
  role: MessageRole;
  /** First 60 characters, on one line. */
  excerpt: string;
  model: string | null;
  status: MessageStatus;
  /** Tools called by this answer (step 32a; absent from older servers). */
  tool_calls?: number;
  children: TreeNode[];
}

export interface ConversationTree {
  current_leaf_id: number | null;
  /** First messages (several when the first question was edited). */
  roots: TreeNode[];
}

/** Every message of the conversation, every branch included. */
export const getConversationTree = (id: string) =>
  apiRequest<ConversationTree>(`/conversations/${id}/tree`);

/** A new conversation holding the branch from the first message down to `messageId`. */
export const duplicateConversation = (id: string, messageId: number) =>
  apiRequest<Conversation>(`/conversations/${id}/duplicate`, {
    method: "POST",
    json: { message_id: messageId },
  });

export const conversationKeys = {
  list: ["conversations"] as const,
  detail: (id: string) => ["conversations", id] as const,
  /** Under detail: refreshed with it. */
  tree: (id: string) => ["conversations", id, "tree"] as const,
};
