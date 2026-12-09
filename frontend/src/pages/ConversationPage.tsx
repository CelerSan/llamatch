import { useTranslation } from "react-i18next";
import { MAX_FILE_MB } from "../api/attachments.ts";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Network, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { artifactKeys, listArtifacts } from "../api/artifacts.ts";
import { ApiError } from "../api/client.ts";
import {
  conversationKeys,
  duplicateConversation,
  getConversation,
  type Message,
  selectBranch,
} from "../api/conversations.ts";
import ArtifactPanel from "../chat/ArtifactPanel.tsx";
import { ArtifactPanelContext, type ArtifactPanelState } from "../chat/artifactPanelContext.ts";
import { ArtifactsContext } from "../chat/artifactsContext.ts";
import { type VisualControl, VisualContext } from "../chat/visualContext.ts";
import { useChatStreams, useLiveAnswer } from "../chat/chatStreamsContext.ts";
import Composer, { type ComposerHandle } from "../chat/Composer.tsx";
import DropZone from "../chat/DropZone.tsx";
import { withLiveAnswer } from "../chat/liveMessages.ts";
import MessageView from "../chat/MessageView.tsx";
import { imageWarning, useModelChoice, videoWarning } from "../chat/modelChoice.ts";
import ModelPicker from "../chat/ModelPicker.tsx";
import { useMcpAvailable } from "../chat/mcpAvailable.ts";
import ToolsButton from "../chat/ToolsButton.tsx";
import ReasoningPicker, { type ReasoningLevel } from "../chat/ReasoningPicker.tsx";
import ModelSettingsButton from "../chat/ModelSettingsButton.tsx";
import TreePanel from "../chat/TreePanel.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import type { Attachment } from "../api/attachments.ts";


/** Distance (px) from the bottom under which the thread follows the answer being written. */
const FOLLOW_MARGIN = 80;

/** An existing conversation (/c/:conversationId). Each conversation gets a fresh view, so a
 * model chosen in one is not carried over to another. */
export default function ConversationPage() {
  const { conversationId } = useParams();
  return <ConversationView key={conversationId} id={conversationId ?? ""} />;
}

/** Its title, the active branch of messages with the answer being written, and the message
 * input at the bottom (with the model of the conversation's last message selected). */
function ConversationView({ id }: { id: string }) {
  const { t } = useTranslation("chat");
  const valid = /^[A-Za-z0-9]{1,32}$/.test(id); // a public id (step 33a); the server says if it exists
  const streams = useChatStreams();
  const live = useLiveAnswer(id);
  const notify = useToast();
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  // « Outils MCP » (step 32c): the conversation's saved choice until the user flips it; sent
  // (and saved) with the next message.
  const mcpAvailable = useMcpAvailable();
  const [mcpChoice, setMcpTools] = useState<boolean | null>(null);
  // Reasoning level (step 32d): the conversation's saved level until the user changes it.
  const [levelChoice, setLevel] = useState<ReasoningLevel | null>(null);
  // « Artefacts » switch (step 34): the conversation's saved choice until the user changes it.
  const [artifactsChoice, setArtifacts] = useState<boolean | null>(null);
  // « Visuels » switch (step 36a): the same.
  const [visualsChoice, setVisuals] = useState<boolean | null>(null);
  const [cardsChoice, setCards] = useState<boolean | null>(null);
  // « Corriger automatiquement » switch (step 36b): the same.
  const [autofixChoice, setAutofix] = useState<boolean | null>(null);
  // Artifact shown in the side panel (step 35), for this conversation only.
  const [panel, setPanel] = useState<(ArtifactPanelState & { conversation: string }) | null>(null);
  const shownArtifact = panel?.conversation === id ? panel : null;
  const panelControl = useMemo(
    () => ({
      shown: shownArtifact,
      open: (artifactId: string, version: number | null) =>
        setPanel({ conversation: id, id: artifactId, version }),
      ask: (artifactId: string) => composerRef.current?.mention(`@${artifactId}`),
    }),
    [shownArtifact, id],
  );
  const followRef = useRef(true); // follow the end unless the user scrolled up
  const query = useQuery({
    queryKey: conversationKeys.detail(id),
    queryFn: () => getConversation(id),
    enabled: valid,
  });
  const artifactList = useQuery({
    queryKey: artifactKeys.list(id),
    queryFn: () => listArtifacts(id),
    enabled: valid,
  });
  const artifactsById = useMemo(
    () => new Map((artifactList.data ?? []).map((a) => [a.id, a])),
    [artifactList.data],
  );
  // Step 38: a new version of the artifact open in the panel (written by the model, or saved)
  // is shown at once.
  const shownLatest = shownArtifact ? artifactsById.get(shownArtifact.id)?.latest_version : undefined;
  const [followed, setFollowed] = useState<{ id: string; latest: number } | null>(null);
  if (shownArtifact && shownLatest !== undefined && (followed?.id !== shownArtifact.id || followed.latest !== shownLatest)) {
    if (followed?.id === shownArtifact.id && shownLatest > followed.latest)
      setPanel({ ...shownArtifact, version: shownLatest });
    setFollowed({ id: shownArtifact.id, latest: shownLatest });
  }
  const lastModel =
    query.data?.last_provider_id != null && query.data.last_model
      ? { provider_id: query.data.last_provider_id, model_id: query.data.last_model }
      : null;
  const choice = useModelChoice(lastModel);
  const messages = withLiveAnswer(query.data?.messages ?? [], live);
  const streaming = live?.status === "streaming";
  const queryClient = useQueryClient();
  const switchVariant = useMutation({
    mutationFn: (messageId: number) => selectBranch(id, messageId),
    onSuccess: (conversation) => queryClient.setQueryData(conversationKeys.detail(id), conversation),
    onError: (error: Error) =>
      notify({ title: t("page.variant_failed"), description: error.message, tone: "error" }),
  });

  const navigate = useNavigate();
  const [treeOpen, setTreeOpen] = useState(false);
  const duplicate = useMutation({
    mutationFn: (messageId: number) => duplicateConversation(id, messageId),
    onSuccess: (copy) => {
      queryClient.setQueryData(conversationKeys.detail(copy.id), copy);
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list, exact: true });
      notify({ title: t("page.copy_created"), description: copy.title, tone: "success" });
      navigate(`/c/${copy.id}`);
    },
    onError: (error: Error) =>
      notify({ title: t("page.copy_failed"), description: error.message, tone: "error" }),
  });
  const activeIds = new Set((query.data?.messages ?? []).map((m) => m.id));
  const busy = !!live || switchVariant.isPending || duplicate.isPending;

  const mcpTools = mcpChoice ?? query.data?.mcp_enabled ?? false;
  const level: ReasoningLevel = levelChoice ?? query.data?.reasoning_level ?? "auto";
  const closePanel = useCallback(() => setPanel(null), []);
  const artifactsOn = artifactsChoice ?? query.data?.artifacts_enabled ?? true;
  const visualsOn = visualsChoice ?? query.data?.visuals_enabled ?? true;
  const cardsOn = cardsChoice ?? query.data?.cards_enabled ?? true;
  const autofixOn = autofixChoice ?? query.data?.autofix_enabled ?? true;
  function mcpField(): {
    mcp_tools?: boolean;
    reasoning_level?: ReasoningLevel;
    artifacts?: boolean;
    visuals?: boolean;
    cards?: boolean;
    autofix?: boolean;
    open_artifact?: string;
  } {
    return {
      ...(mcpAvailable ? { mcp_tools: mcpTools } : {}),
      ...(levelChoice !== null ? { reasoning_level: levelChoice } : {}),
      ...(artifactsChoice !== null ? { artifacts: artifactsChoice } : {}),
      ...(visualsChoice !== null ? { visuals: visualsChoice } : {}),
      ...(cardsChoice !== null ? { cards: cardsChoice } : {}),
      ...(autofixChoice !== null ? { autofix: autofixChoice } : {}),
      // Step 38: the model gets the latest version of the artifact open in the panel.
      ...(shownArtifact ? { open_artifact: shownArtifact.id } : {}),
    };
  }

  function edit(message: Message, text: string) {
    const model = choice.selected;
    if (!model) {
      notify({ title: t("page.choose_model_first"), tone: "error" });
      return;
    }
    followRef.current = true;
    void streams.start(
      id,
      {
        kind: "edit",
        input: {
          ...mcpField(),
          content: text,
          provider_id: model.provider_id,
          model: model.model_id,
          parent_id: message.parent_id,
        },
        siblingIds: message.sibling_ids,
      },
      model.provider_name,
    );
  }

  function regenerate(message: Message) {
    const model = choice.selected;
    if (!model || message.parent_id === null) {
      notify({ title: t("page.choose_model_first"), tone: "error" });
      return;
    }
    followRef.current = true;
    void streams.start(
      id,
      {
        kind: "regenerate",
        messageId: message.id,
        questionId: message.parent_id,
        siblingIds: message.sibling_ids,
        provider_id: model.provider_id,
        model: model.model_id,
        ...mcpField(),
      },
      model.provider_name,
    );
  }

  // Escape stops the answer being written — unless it already closed a menu, a dialog or an
  // editor (they mark the key as used).
  useEffect(() => {
    if (!streaming) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) streams.stop(id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [streaming, streams, id]);

  // Follow the text as it arrives, unless the user scrolled up to read.
  const lastText = messages.length ? messages[messages.length - 1].content : "";
  useLayoutEffect(() => {
    const area = scrollRef.current;
    if (area && followRef.current) area.scrollTop = area.scrollHeight;
  }, [messages.length, lastText, live?.reasoning, query.data]);

  function onScroll() {
    const area = scrollRef.current;
    if (!area) return;
    followRef.current = area.scrollHeight - area.scrollTop - area.clientHeight < FOLLOW_MARGIN;
  }

  function onSend(text: string, attachments: Attachment[]) {
    // The previous answer's connection is still open (title being written): keep the text.
    if (streams.isStreaming(id)) return false;
    const model = choice.selected;
    if (!model) {
      notify({ title: t("page.choose_model_first"), tone: "error" });
      return false;
    }
    followRef.current = true;
    void streams.send(
      id,
      {
        content: text,
        provider_id: model.provider_id,
        model: model.model_id,
        ...(attachments.length ? { attachment_ids: attachments.map((a) => a.id) } : {}),
        ...mcpField(),
      },
      model.provider_name,
      attachments,
    );
  }

  // A question sent by a visual (step 36a, sendPrompt): like a message of the user, shown as
  // such; refused while an answer is being written.
  const sendRef = useRef(onSend);
  const busyRef = useRef(busy);
  useEffect(() => {
    sendRef.current = onSend;
    busyRef.current = busy;
  });
  const visualControl = useMemo<VisualControl>(
    () => ({
      conversationId: id,
      prompt: (text) => {
        if (busyRef.current) {
          notify({ title: t("page.visual_prompt_busy"), tone: "info" });
          return;
        }
        sendRef.current(text, []);
      },
    }),
    [id, notify, t],
  );

  const notFound = !valid || (query.error instanceof ApiError && query.error.status === 404);
  if (notFound) {
    return (
      <main className="mx-auto max-w-reading px-6 py-16 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{t("page.not_found")}</h1>
        <p className="mt-2 text-fg-muted">{t("page.not_found_text")}</p>
        <Link to="/" className="mt-6 inline-block text-accent underline-offset-4 hover:underline">
          {t("page.start_new")}
        </Link>
      </main>
    );
  }

  return (
    <main className="flex h-full">
      <DropZone
        onFiles={(files) => composerRef.current?.addFiles(files)}
        hint={t("page.drop_hint", { max: MAX_FILE_MB })}
        className="flex min-w-0 flex-1 flex-col"
      >
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 px-6">
        <h1 className="truncate text-sm font-medium text-fg">
          {query.data?.title ?? "Conversation"}
        </h1>
        <IconButton
          label={treeOpen ? "Masquer l'arbre" : "Afficher l'arbre"}
          icon={<Network size={18} aria-hidden />}
          size="sm"
          aria-pressed={treeOpen}
          onClick={() => setTreeOpen((open) => !open)}
          className={treeOpen ? "text-accent" : undefined}
        />
      </header>
      <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto px-4" data-scroll-area>
        <div className="mx-auto max-w-reading space-y-8 py-6">
          {query.isPending && !live && (
            <div className="flex justify-center py-10">
              <Spinner size={32} />
            </div>
          )}
          {query.isError && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {query.error.message}
            </p>
          )}
          {query.isSuccess && messages.length === 0 && (
            <p className="py-10 text-center text-fg-muted">{t("page.empty")}</p>
          )}
          <ArtifactPanelContext.Provider value={panelControl}>
          <ArtifactsContext.Provider value={artifactsById}>
          <VisualContext.Provider value={visualControl}>
          {messages.map((message, index) => (
            <MessageView
              key={message.id}
              message={message}
              answer={message.role === "user" ? messages[index + 1] : undefined}
              onSelectVariant={(messageId) => switchVariant.mutate(messageId)}
              onRegenerate={choice.selected ? regenerate : undefined}
              onEdit={choice.selected ? edit : undefined}
              onDuplicate={(messageId) => duplicate.mutate(messageId)}
              busy={busy}
            />
          ))}
          </VisualContext.Provider>
          </ArtifactsContext.Provider>
          </ArtifactPanelContext.Provider>
        </div>
      </div>
      <div className="shrink-0 px-4 pb-4">
        {choice.unavailable && (
          <p
            role="alert"
            className="mx-auto mb-2 flex max-w-reading items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning"
          >
            <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
            {t("page.model_gone", { model: choice.unavailable })}
          </p>
        )}
        <Composer
          ref={composerRef}
          onSend={onSend}
          allowFiles
          contextLength={choice.selected?.context_length}
          model={choice.selected}
          imageWarning={imageWarning(choice.selected)}
          videoWarning={videoWarning(choice.selected)}
          streaming={streaming}
          sendBlocked={streams.isStreaming(id)}
          onStop={() => streams.stop(id)}
          disabled={!choice.selected}
          trailing={<ModelPicker choice={choice} align="end" />}
          toolbar={
            <>
              <ModelSettingsButton model={choice.selected} />
              <ReasoningPicker level={level} onChange={setLevel} />
              <ToolsButton
                model={choice.selected}
                mcpAvailable={mcpAvailable}
                mcpOn={mcpTools}
                onMcpChange={setMcpTools}
                artifactsOn={artifactsOn}
                onArtifactsChange={setArtifacts}
                visualsOn={visualsOn}
                onVisualsChange={setVisuals}
                cardsOn={cardsOn}
                onCardsChange={setCards}
                autofixOn={autofixOn}
                onAutofixChange={setAutofix}
              />
            </>
          }
          className="mx-auto max-w-reading"
        />
      </div>
      </DropZone>
      {shownArtifact && (
        <ArtifactPanel
          key={shownArtifact.id}
          shown={shownArtifact}
          onVersion={(version) => setPanel({ ...shownArtifact, version })}
          onClose={closePanel}
          onAsk={(artifactId) => composerRef.current?.mention(`@${artifactId}`)}
        />
      )}
      {treeOpen && (
        <TreePanel
          conversationId={id}
          activeIds={activeIds}
          onSelect={(messageId) => switchVariant.mutate(messageId)}
          onDuplicate={(messageId) => duplicate.mutate(messageId)}
          onClose={() => setTreeOpen(false)}
          busy={busy}
        />
      )}
    </main>
  );
}
