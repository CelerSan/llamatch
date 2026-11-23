import type { Message } from "../api/conversations.ts";
import type { LiveAnswer } from "./chatStreams.ts";

const NOW = () => new Date().toISOString();

function placeholder(fields: Partial<Message> & Pick<Message, "id" | "role">): Message {
  return {
    parent_id: null,
    content: "",
    reasoning: null,
    provider_id: null,
    provider_name: null,
    model: null,
    status: "complete",
    metadata: {},
    created_at: NOW(),
    updated_at: NOW(),
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [],
    attachments: [],
    ...fields,
  };
}

/** The saved messages, followed by the question and the answer being written. A new
 * variant (regeneration of an answer, or edited question) replaces the old one and what
 * followed it on screen. */
export function withLiveAnswer(saved: Message[], live: LiveAnswer | undefined): Message[] {
  if (!live) return saved;
  if (live.regenerating) {
    const { questionId, siblingIds } = live.regenerating;
    const end = saved.findIndex((m) => m.id === questionId);
    const before = end === -1 ? saved : saved.slice(0, end + 1);
    const ids = [...siblingIds.filter((id) => id !== live.assistantId), live.assistantId ?? -2];
    return [
      ...before,
      placeholder({
        id: live.assistantId ?? -2,
        parent_id: questionId,
        role: "assistant",
        content: live.content,
        reasoning: live.reasoning || null,
        provider_id: live.providerId,
        provider_name: live.providerName,
        model: live.model,
        status: live.status,
        metadata: live.error ? { ...live.metadata, error: live.error } : live.metadata,
        sibling_count: ids.length,
        sibling_position: ids.length,
        sibling_ids: ids,
      }),
    ];
  }
  const liveIds = new Set([live.userId, live.assistantId].filter((id) => id !== null));
  let before = saved.filter((m) => !liveIds.has(m.id));
  let userVariants: Partial<Message> = {};
  if (live.editing) {
    const { keepUntil, siblingIds } = live.editing;
    const end = keepUntil === null ? -1 : saved.findIndex((m) => m.id === keepUntil);
    before = saved.slice(0, end + 1);
    const ids = [...siblingIds.filter((id) => id !== live.userId), live.userId ?? -1];
    userVariants = {
      parent_id: keepUntil,
      sibling_ids: ids,
      sibling_count: ids.length,
      sibling_position: ids.length,
    };
  }
  const user = placeholder({
    id: live.userId ?? -1,
    role: "user",
    content: live.userText,
    attachments: live.userAttachments,
    ...userVariants,
  });
  const assistant = placeholder({
    id: live.assistantId ?? -2,
    parent_id: user.id,
    role: "assistant",
    content: live.content,
    reasoning: live.reasoning || null,
    provider_id: live.providerId,
    provider_name: live.providerName,
    model: live.model,
    status: live.status,
    metadata: live.error ? { ...live.metadata, error: live.error } : live.metadata,
  });
  return [...before, user, assistant];
}

/** Title of a new conversation: the start of its first message. */
export function titleFrom(text: string, max = 60): string {
  const line = text.trim().split("\n")[0].replace(/\s+/g, " ");
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
