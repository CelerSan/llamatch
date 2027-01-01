import { apiRequest } from "./client.ts";
import type { ConversationSummary } from "./conversations.ts";

/** A piece of text: a word that was searched for, or what is around. */
export interface TextPart {
  text: string;
  match: boolean;
}

export interface SearchResult {
  conversation: ConversationSummary;
  /** The message that answers best; null when only the title does. */
  message_id: number | null;
  /** Of that message. */
  excerpt: TextPart[];
}

/** In the messages and titles of every workspace of the user: titles first, then most recent. */
export const searchConversations = (query: string, signal?: AbortSignal) =>
  apiRequest<SearchResult[]>("/search", { method: "POST", json: { query }, signal });
