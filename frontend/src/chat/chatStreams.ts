import i18n from "../i18n/index.ts";
import type { QueryClient } from "@tanstack/react-query";
import type { Attachment } from "../api/attachments.ts";
import {
  type ChatEvent,
  regenerateMessage,
  sendMessage,
  type SendMessageInput,
  type ToolCallRecord,
  toolRounds,
} from "../api/chat.ts";
import { artifactDetailKeys, artifactKeys, type ArtifactSummary } from "../api/artifacts.ts";
import { checkArtifact } from "../artifacts/browserCheck.ts";
import { ApiError } from "../api/client.ts";
import { suspectServer } from "../api/serverLink.ts";
import {
  type Conversation,
  conversationKeys,
  type ConversationSummary,
  type MessageStatus,
} from "../api/conversations.ts";
import { WRITING_KEY, writingArtifact } from "./writingArtifact.ts";

/** The call record carried by a tool event (without the event's own fields). */
function callOf(event: ToolCallRecord): ToolCallRecord {
  const { id, name, arguments: args, status, result, duration_ms, approval_id } = event;
  return {
    id,
    name,
    arguments: args,
    status,
    ...(result !== undefined ? { result } : {}),
    ...(duration_ms !== undefined ? { duration_ms } : {}),
    ...(approval_id !== undefined ? { approval_id } : {}),
  };
}

/** An answer being written (or just finished), shown until the saved version is loaded. */
export interface LiveAnswer {
  conversationId: string;
  userText: string;
  /** Images sent with the question. */
  userAttachments: Attachment[];
  userId: number | null;
  assistantId: number | null;
  providerId: number;
  providerName: string | null;
  model: string;
  content: string;
  reasoning: string;
  status: MessageStatus;
  error: string | null;
  metadata: Record<string, unknown>;
  /** Set when this answer is a new variant of an existing one (regeneration). */
  regenerating: { questionId: number; siblingIds: number[] } | null;
  /** Set when the question is an edited version of a sent message: the messages after
   * `keepUntil` (null: all of them) belong to the old branch. */
  editing: { keepUntil: number | null; siblingIds: number[] } | null;
}

/** What to stream: a new message, or a new variant of an answer. */
export type StreamRequest =
  | { kind: "send"; input: SendMessageInput; attachments?: Attachment[] }
  | { kind: "edit"; input: SendMessageInput; siblingIds: number[]; attachments?: Attachment[] }
  | {
      kind: "regenerate";
      messageId: number;
      questionId: number;
      siblingIds: number[];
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
    };

type Listener = () => void;


/**
 * The answers being streamed, one per conversation. They live above the pages, so an answer
 * goes on when the user opens another conversation; only stop() interrupts it.
 */
export class ChatStreams {
  private live = new Map<string, LiveAnswer>();
  private controllers = new Map<string, AbortController>();
  private listeners = new Set<Listener>();
  private readonly queryClient: QueryClient;
  /** Delay before reloading an interrupted answer (the server saves it when it notices). */
  settleDelay = 400;

  constructor(queryClient: QueryClient) {
    this.queryClient = queryClient;
  }

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get = (conversationId: string) => this.live.get(conversationId);

  isStreaming(conversationId: string) {
    return this.controllers.has(conversationId);
  }

  private set(conversationId: string, update: Partial<LiveAnswer>) {
    const current = this.live.get(conversationId);
    if (!current) return;
    this.live.set(conversationId, { ...current, ...update });
    this.listeners.forEach((listener) => listener());
  }

  private apply(conversationId: string, event: ChatEvent) {
    const current = this.live.get(conversationId);
    if (!current) return;
    switch (event.type) {
      case "user_message":
        return this.set(conversationId, { userId: event.id });
      case "assistant_start":
        return this.set(conversationId, {
          assistantId: event.id,
          model: event.model,
          ...(event.persona ? { metadata: { ...current.metadata, persona: event.persona } } : {}),
        });
      case "context_trimmed":
        return this.set(conversationId, {
          metadata: { ...current.metadata, trimmed_messages: event.removed, max_context: event.max_context },
        });
      case "files_truncated":
        return this.set(conversationId, {
          metadata: { ...current.metadata, truncated_files: event.files, max_context: event.max_context },
        });
      case "sources":
        return this.set(conversationId, {
          metadata: {
            ...current.metadata,
            sources: event.sources,
            ...(event.error ? { documents_error: event.error } : {}),
          },
        });
      case "reasoning_delta":
        return this.set(conversationId, { reasoning: current.reasoning + event.text });
      case "content_delta":
        return this.set(conversationId, { content: current.content + event.text });
      case "error":
        return this.set(conversationId, { error: event.message });
      case "conversation_title":
        this.showTitle(event.id, event.title);
        return;
      case "tool_call_start": {
        // The text written so far belongs to this round: the final answer starts afresh.
        const rounds = toolRounds(current.metadata).slice();
        const started = rounds[event.round] !== undefined;
        const round = rounds[event.round] ?? { content: event.content, calls: [] };
        rounds[event.round] = { ...round, calls: [...round.calls, callOf(event)] };
        return this.set(conversationId, {
          metadata: { ...current.metadata, tool_rounds: rounds },
          ...(started ? {} : { content: "" }),
        });
      }
      case "tool_call_end": {
        const rounds = toolRounds(current.metadata).slice();
        const round = rounds[event.round];
        if (!round) return;
        const call = callOf(event);
        rounds[event.round] = { ...round, calls: round.calls.map((c) => (c.id === call.id ? call : c)) };
        return this.set(conversationId, { metadata: { ...current.metadata, tool_rounds: rounds } });
      }
      case "tool_approval_required":
        return; // the call already waits ("pending", with its approval id) since tool_call_start
      case "tool_approval_decided": {
        // Allowed: it runs now; refused or too late: tool_call_end brings the result.
        const rounds = toolRounds(current.metadata).slice();
        const round = rounds[event.round];
        if (!round) return;
        const allowed = event.decision === "allow" || event.decision === "allow_conversation";
        rounds[event.round] = {
          ...round,
          calls: round.calls.map((c) => {
            if (c.id !== event.id) return c;
            const next: ToolCallRecord = { ...c, status: allowed ? "running" : c.status };
            delete next.approval_id;
            return next;
          }),
        };
        return this.set(conversationId, { metadata: { ...current.metadata, tool_rounds: rounds } });
      }
      case "artifact_start":
        return this.set(conversationId, {
          metadata: {
            ...current.metadata,
            [WRITING_KEY]: {
              id: event.id,
              title: event.title,
              artifact_type: event.artifact_type,
              update: event.update,
              chars: 0,
            },
          },
        });
      case "artifact_delta": {
        const writing = writingArtifact(current.metadata);
        if (!writing || writing.id !== event.id) return;
        return this.set(conversationId, {
          metadata: {
            ...current.metadata,
            [WRITING_KEY]: { ...writing, chars: writing.chars + event.text.length },
          },
        });
      }
      case "artifact_end": {
        const metadata = { ...current.metadata };
        delete metadata[WRITING_KEY];
        this.saveArtifact(conversationId, event);
        if (event.check && current.assistantId)
          void checkArtifact(current.assistantId, event.id, event.version);
        return this.set(conversationId, { metadata });
      }
      case "assistant_end":
        return this.set(conversationId, {
          status: event.status,
          metadata: { ...current.metadata, ...event.metadata },
        });
    }
  }

  /** An artifact the model just wrote, known at once by the cards (its reference follows). */
  private saveArtifact(
    conversationId: string,
    event: Extract<ChatEvent, { type: "artifact_end" }>,
  ) {
    // Step 38: its history and "latest" are read again (the panel may show them).
    void this.queryClient.invalidateQueries({ queryKey: artifactDetailKeys.versions(event.id) });
    void this.queryClient.invalidateQueries({ queryKey: artifactDetailKeys.version(event.id, null) });
    this.queryClient.setQueryData<ArtifactSummary[]>(artifactKeys.list(conversationId), (list) => {
      if (!list) return list;
      const now = new Date().toISOString();
      const old = list.find((a) => a.id === event.id);
      const incomplete = (old?.incomplete_versions ?? []).filter((v) => v !== event.version);
      const updated: ArtifactSummary = {
        id: event.id,
        conversation_id: conversationId,
        type: event.artifact_type,
        title: event.title,
        latest_version: Math.max(event.version, old?.latest_version ?? 0),
        incomplete_versions: event.incomplete ? [...incomplete, event.version] : incomplete,
        created_at: old?.created_at ?? now,
        updated_at: now,
      };
      return old ? list.map((a) => (a.id === event.id ? updated : a)) : [...list, updated];
    });
  }

  /** The title written by the model, shown at once in the sidebar and the page. */
  private showTitle(conversationId: string, title: string) {
    this.queryClient.setQueryData<ConversationSummary[]>(conversationKeys.list, (list) =>
      list?.map((c) => (c.id === conversationId ? { ...c, title } : c)),
    );
    this.queryClient.setQueryData<Conversation>(conversationKeys.detail(conversationId), (c) =>
      c ? { ...c, title } : c,
    );
  }

  /** Sends a message in a conversation and follows its answer. */
  send(
    conversationId: string,
    input: SendMessageInput,
    providerName: string | null = null,
    attachments: Attachment[] = [],
  ) {
    return this.start(conversationId, { kind: "send", input, attachments }, providerName);
  }

  /** Writes a new variant of an answer (the old one is kept) and follows it. */
  async start(conversationId: string, request: StreamRequest, providerName: string | null = null) {
    if (this.controllers.has(conversationId)) return;
    const controller = new AbortController();
    this.controllers.set(conversationId, controller);
    const model = request.kind === "regenerate" ? request : request.input;
    this.live.set(conversationId, {
      conversationId,
      userText: request.kind === "regenerate" ? "" : request.input.content,
      userAttachments: request.kind === "regenerate" ? [] : (request.attachments ?? []),
      userId: request.kind === "regenerate" ? request.questionId : null,
      assistantId: null,
      providerId: model.provider_id,
      providerName,
      model: model.model,
      content: "",
      reasoning: "",
      status: "streaming",
      error: null,
      metadata: {},
      editing:
        request.kind === "edit"
          ? { keepUntil: request.input.parent_id ?? null, siblingIds: request.siblingIds }
          : null,
      regenerating:
        request.kind === "regenerate"
          ? { questionId: request.questionId, siblingIds: request.siblingIds }
          : null,
    });
    this.listeners.forEach((listener) => listener());

    let interrupted = false;
    try {
      const onEvent = (event: ChatEvent) => this.apply(conversationId, event);
      if (request.kind !== "regenerate") {
        await sendMessage(conversationId, request.input, onEvent, controller.signal);
      } else {
        await regenerateMessage(
          request.messageId,
          {
            provider_id: request.provider_id,
            model: request.model,
            ...(request.persona_id !== undefined ? { persona_id: request.persona_id } : {}),
            ...(request.mcp_tools !== undefined ? { mcp_tools: request.mcp_tools } : {}),
            ...(request.reasoning_level ? { reasoning_level: request.reasoning_level } : {}),
            ...(request.artifacts !== undefined ? { artifacts: request.artifacts } : {}),
            ...(request.visuals !== undefined ? { visuals: request.visuals } : {}),
            ...(request.cards !== undefined ? { cards: request.cards } : {}),
            ...(request.documents !== undefined ? { documents: request.documents } : {}),
            ...(request.autofix !== undefined ? { autofix: request.autofix } : {}),
            ...(request.open_artifact !== undefined ? { open_artifact: request.open_artifact } : {}),
          },
          onEvent,
          controller.signal,
        );
      }
      if (this.live.get(conversationId)?.status === "streaming") {
        // The stream ended without its last event.
        void suspectServer();
        this.set(conversationId, { status: "error", error: i18n.t("chat:stream.cut") });
      }
    } catch (error) {
      if (controller.signal.aborted) {
        interrupted = true;
        this.set(conversationId, { status: "interrupted" });
      } else {
        const message = error instanceof ApiError ? error.message : i18n.t("chat:stream.cut");
        this.set(conversationId, { status: "error", error: message });
      }
    } finally {
      this.controllers.delete(conversationId);
      this.listeners.forEach((listener) => listener());
    }
    await this.reload(conversationId, interrupted);
  }

  /** Stop button: closes the connection; the backend stops the model and keeps the text. */
  stop(conversationId: string) {
    this.controllers.get(conversationId)?.abort();
  }

  /** Reloads the saved conversation, then shows it instead of the live answer. */
  private async reload(conversationId: string, interrupted: boolean) {
    const answer = this.live.get(conversationId);
    void this.queryClient.invalidateQueries({ queryKey: conversationKeys.list, exact: true });
    void this.queryClient.invalidateQueries({ queryKey: artifactKeys.list(conversationId) });
    if (!answer?.assistantId) return; // refused before anything was saved: keep the error shown
    for (let attempt = 0; attempt < 5; attempt++) {
      if (interrupted || attempt > 0) await new Promise((r) => setTimeout(r, this.settleDelay));
      await this.queryClient.invalidateQueries({ queryKey: conversationKeys.detail(conversationId) });
      const saved = this.queryClient
        .getQueryData<Conversation>(conversationKeys.detail(conversationId))
        ?.messages.find((m) => m.id === answer.assistantId);
      if (saved && saved.status !== "streaming") break;
    }
    if (!this.controllers.has(conversationId)) {
      this.live.delete(conversationId);
      this.listeners.forEach((listener) => listener());
    }
  }
}
