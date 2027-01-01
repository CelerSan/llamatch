import type { Source } from "../chat/citations.ts";
import i18n from "../i18n/index.ts";
import { ApiError, apiRequest, errorFromResponse, languageHeader, unreachable } from "./client.ts";
import { suspectServer } from "./serverLink.ts";
import type { ConversationSummary, MessageStatus } from "./conversations.ts";
import type { ArtifactType } from "./artifacts.ts";
import { createSseParser } from "./sse.ts";

export interface AvailableModel {
  provider_id: number;
  provider_name: string;
  model_id: string;
  /** What the model reads: the administrator's choice, else what its server announces. */
  supports_vision: boolean;
  supports_video: boolean;
  supports_audio: boolean;
  /** Tokens: the administrator's maximum context, else the server's (null: unknown). */
  context_length: number | null;
  /** What the server announces (null: it says nothing). */
  detected: {
    vision: boolean | null;
    video: boolean | null;
    audio: boolean | null;
    context_length: number | null;
  };
  /** What a video costs this model, measured on its server (null: not measured). */
  video_cost?: VideoCost | null;
  /** Not offered in the picker (conversations already using it keep working). */
  hidden?: boolean;
  /** Shown first in the picker. */
  favorite?: boolean;
  /** Added by hand by an administrator (its server does not list it). */
  manual?: boolean;
}

/** tokens ≈ min(duration × (per_pixel × width × height + per_second), max_tokens) (step 29f). */
export interface VideoCost {
  per_pixel: number;
  per_second: number;
  measured_at: string;
  /** The server's cap for one video (null: none seen). */
  max_tokens?: number | null;
}

export function estimateVideo(
  cost: VideoCost,
  video: { duration?: number | null; width?: number | null; height?: number | null },
): number | null {
  if (!video.duration || !video.width || !video.height) return null;
  const tokens = Math.ceil(
    video.duration * (cost.per_pixel * video.width * video.height + cost.per_second),
  );
  return cost.max_tokens ? Math.min(tokens, cost.max_tokens) : tokens;
}

/** The ticked boxes of the `index`-th card (a « steps » card) of an answer (step 39b). */
export const saveStepChecks = (messageId: number, index: number, checked: boolean[]) =>
  apiRequest<void>(`/messages/${messageId}/cards/${index}/checks`, {
    method: "PUT",
    json: { checked },
  });

/** Models of every enabled provider the user may use. */
export const listModels = () => apiRequest<AvailableModel[]>("/models");

export interface ModelRef {
  provider_id: number;
  model_id: string;
}

/** The model an administrator chose for new conversations (null: none, or not for this user). */
export const getDefaultModel = () => apiRequest<ModelRef | null>("/models/default");

/** `title` is shown at once; with `autoTitle`, the model replaces it after the first answer. */
export const createConversation = (title: string, autoTitle = false, workspaceId?: string) =>
  apiRequest<ConversationSummary>("/conversations", {
    method: "POST",
    json: { title, auto_title: autoTitle, ...(workspaceId ? { workspace_id: workspaceId } : {}) },
  });

export interface SendMessageInput {
  content: string;
  provider_id: number;
  model: string;
  /** Persona that answers, with its own model (step 42); null: the model above. */
  persona_id?: string | null;
  /** Omitted: after the branch being shown. */
  parent_id?: number | null;
  /** Files uploaded with uploadFile(). */
  attachment_ids?: number[];
  /** « Outils MCP » switch (step 32c), saved with the conversation; omitted: unchanged. */
  mcp_tools?: boolean;
  /** Reasoning level (step 32d), saved with the conversation; omitted: unchanged. */
  reasoning_level?: "auto" | "off" | "low" | "medium" | "high";
  /** « Artefacts » switch (step 34), saved with the conversation; omitted: unchanged. */
  artifacts?: boolean;
  /** « Visuels » switch (step 36a), saved with the conversation; omitted: unchanged. */
  visuals?: boolean;
  /** « Cartes » switch (step 39a), saved with the conversation; omitted: unchanged. */
  cards?: boolean;
  /** « Documents » switch (step 48), saved with the conversation; omitted: unchanged. */
  documents?: boolean;
  /** « Corriger automatiquement » switch (step 36b), saved with the conversation. */
  autofix?: boolean;
  /** The artifact open in the side panel (step 38). */
  open_artifact?: string;
}

/** An artifact the model is writing (step 34), from artifact_start to artifact_end. */
export interface ArtifactEventInfo {
  id: string;
  /** null until the content shows what it is. */
  artifact_type: ArtifactType | null;
  title: string;
}

/** A text file cut down to fit the model's context (answer metadata `truncated_files`). */
export interface TruncatedFile {
  name: string;
  kept_tokens: number;
  total_tokens: number;
}

/** One tool called by the model (step 32a). Arguments and result are untrusted data. */
export interface ToolCallRecord {
  id: string;
  name: string;
  /** JSON text, as the model wrote it. */
  arguments: string;
  /** pending: waits for the user's approval (step 32b); refused: not run. */
  status: "pending" | "running" | "success" | "error" | "refused" | "interrupted";
  result?: string;
  duration_ms?: number;
  /** Set while the call waits for the user's decision (step 32b). */
  approval_id?: string;
}

/** A round of tool calls, with the text the model wrote before asking for them
 * (answer metadata `tool_rounds`). */
export interface ToolRound {
  content: string;
  calls: ToolCallRecord[];
}

/** The tool rounds of an answer's metadata (empty when it called none). */
export function toolRounds(metadata: Record<string, unknown>): ToolRound[] {
  return Array.isArray(metadata.tool_rounds) ? (metadata.tool_rounds as ToolRound[]) : [];
}

/** Events of a streamed answer (see backend/llamatch/chat.py). */
export type ChatEvent =
  | { type: "user_message"; id: number; parent_id: number | null }
  | {
      type: "assistant_start";
      id: number;
      parent_id: number;
      provider_id: number;
      model: string;
      persona?: { id: string; name: string };
    }
  | { type: "context_trimmed"; removed: number; max_context: number }
  | { type: "files_truncated"; files: TruncatedFile[]; max_context: number }
  /** Every passage of the documents given so far (step 48), or why they were not searched. */
  | { type: "sources"; sources: Source[]; error: string | null }
  | { type: "reasoning_delta"; text: string }
  | { type: "content_delta"; text: string }
  | { type: "error"; kind: string; message: string }
  | { type: "conversation_title"; id: string; title: string }
  | ({ type: "tool_call_start"; round: number; content: string } & ToolCallRecord)
  | ({ type: "tool_call_end"; round: number } & ToolCallRecord)
  | { type: "tool_approval_required"; round: number; id: string; approval_id: string; name: string }
  | { type: "tool_approval_decided"; round: number; id: string; decision: string }
  | ({ type: "artifact_start"; update: boolean } & ArtifactEventInfo)
  | { type: "artifact_delta"; id: string; text: string }
  | ({
      type: "artifact_end";
      artifact_type: ArtifactType;
      version: number;
      incomplete: boolean;
      /** Set when the answer waits for this browser's check (step 36b). */
      check?: "mermaid" | "react";
    } & Omit<ArtifactEventInfo, "artifact_type">)
  | {
      type: "assistant_end";
      id: number;
      status: MessageStatus;
      metadata: Record<string, unknown>;
    };

const KNOWN = new Set([
  "user_message",
  "assistant_start",
  "context_trimmed",
  "files_truncated",
  "sources",
  "reasoning_delta",
  "content_delta",
  "error",
  "assistant_end",
  "conversation_title",
  "tool_call_start",
  "tool_call_end",
  "tool_approval_required",
  "tool_approval_decided",
  "artifact_start",
  "artifact_delta",
  "artifact_end",
]);

/**
 * Sends a message and calls `onEvent` for each event of the answer, as it arrives.
 * Resolves when the answer ends. Aborting `signal` stops it (the backend then saves the
 * answer as "interrupted"). Throws an ApiError if the message is refused (403, 404, 422…)
 * or the server cannot be reached.
 */
export function sendMessage(
  conversationId: string,
  input: SendMessageInput,
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamAnswer(`/api/conversations/${conversationId}/messages`, input, onEvent, signal);
}

/** A new answer to the same question, beside `messageId` (same events as sendMessage). */
export function regenerateMessage(
  messageId: number,
  model: {
    provider_id: number;
    model: string;
    persona_id?: string | null;
    mcp_tools?: boolean;
    reasoning_level?: SendMessageInput["reasoning_level"];
    artifacts?: boolean;
    visuals?: boolean;
    cards?: boolean;
    documents?: boolean;
    autofix?: boolean;
    open_artifact?: string;
  },
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamAnswer(`/api/messages/${messageId}/regenerate`, model, onEvent, signal);
}

/** What the browser tells the server for the browser tools (step 32a): its time zone and
 * its system. Nothing else is read. */
export interface ClientInfo {
  timezone: string | null;
  os: string | null;
}

export function detectOs(
  userAgent: string,
  platform?: string,
): "Linux" | "Windows" | "macOS" | "Android" | "iOS" | "ChromeOS" | null {
  const hint = `${platform ?? ""} ${userAgent}`;
  if (/Android/i.test(hint)) return "Android";
  if (/iPhone|iPad|iPod|\biOS\b/i.test(hint)) return "iOS";
  if (/CrOS|Chrome OS|ChromeOS/i.test(hint)) return "ChromeOS";
  if (/Windows|Win32|Win64/i.test(hint)) return "Windows";
  if (/Mac/i.test(hint)) return "macOS";
  if (/Linux|X11/i.test(hint)) return "Linux";
  return null;
}

export function clientInfo(): ClientInfo {
  let timezone: string | null;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    timezone = null;
  }
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return { timezone, os: detectOs(navigator.userAgent, data?.platform) };
}

async function streamAnswer(
  url: string,
  input: object,
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "text/event-stream", "Content-Type": "application/json", ...languageHeader() },
      // checks: this browser checks the Mermaid diagrams and React components of the answer
      // (steps 36b, 37).
      body: JSON.stringify({ ...input, client: clientInfo(), checks: true }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw unreachable();
  }
  if (!response.ok) throw await errorFromResponse(response);
  if (!response.body) throw new ApiError(0, i18n.t("common:errors.empty_response"));

  const parser = createSseParser(({ event, data }) => {
    if (!KNOWN.has(event)) return;
    onEvent({ type: event, ...JSON.parse(data) } as ChatEvent);
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  // Stop reading as soon as the caller aborts (closing the stream closes the connection).
  const cancel = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    if (signal?.aborted) throw new DOMException("Answer stopped.", "AbortError");
    parser.push(decoder.decode());
    parser.flush();
  } catch (error) {
    if (!signal?.aborted) void suspectServer();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
