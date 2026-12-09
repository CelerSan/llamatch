import type { Attachment } from "./attachments.ts";
import { apiRequest, errorFromResponse, languageHeader, unreachable } from "./client.ts";

export type MessageRole = "system" | "user" | "assistant";
export type MessageStatus = "complete" | "streaming" | "interrupted" | "error";

export interface ConversationSummary {
  /** Public id (step 33a): 12 letters and digits, never the internal number. */
  id: string;
  title: string;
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
  /** « Outils MCP » switch of the composer (step 32c; absent from older servers). */
  mcp_enabled?: boolean;
  /** « Artefacts » switch of the composer (step 34; absent from older servers: on). */
  artifacts_enabled?: boolean;
  /** « Visuels » switch of the composer (step 36a; absent from older servers: on). */
  visuals_enabled?: boolean;
  /** « Cartes » switch (step 39a). */
  cards_enabled?: boolean;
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

export type ExportFormat = "json" | "md";

/** Downloads the conversation: JSON (every branch) or Markdown (the branch shown).
 * Throws an ApiError when the export is refused. */
export async function downloadExport(id: string, format: ExportFormat): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`/api/conversations/${id}/export?format=${format}`, {
      credentials: "same-origin",
      headers: languageHeader(),
    });
  } catch {
    throw unreachable();
  }
  if (!response.ok) throw await errorFromResponse(response);
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `llamatch-conversation.${format}`;
  const url = URL.createObjectURL(await response.blob());
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return name;
}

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
