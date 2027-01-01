import { useTranslation } from "react-i18next";
import { MAX_FILE_MB } from "../api/attachments.ts";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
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
import { useAuth } from "../auth/AuthContext.ts";
import { draftKey } from "../chat/messageDrafts.ts";
import { CONVERSATION_MIN, PANEL_DEFAULT, TREE_WIDTH } from "../chat/artifactPanelWidth.ts";
import { useSidebarRoom } from "../layout/sidebarRoom.ts";
import { useConfirmLeave } from "../unsaved/unsavedContext.ts";
import { ArtifactPanelContext, type ArtifactPanelState } from "../chat/artifactPanelContext.ts";
import { ArtifactsContext } from "../chat/artifactsContext.ts";
import { type VisualControl, VisualContext } from "../chat/visualContext.ts";
import { useChatStreams, useLiveAnswer } from "../chat/chatStreamsContext.ts";
import { useCommands } from "../commands/useCommands.ts";
import { useDictationStatus } from "../dictation/useDictationStatus.ts";
import Composer, { type ComposerHandle } from "../chat/Composer.tsx";
import DropZone from "../chat/DropZone.tsx";
import { withLiveAnswer } from "../chat/liveMessages.ts";
import MessageView from "../chat/MessageView.tsx";
import NoModelCard from "../chat/NoModelCard.tsx";
import { imageWarning, useModelChoice, videoWarning } from "../chat/modelChoice.ts";
import ConversationHeader from "../chat/ConversationHeader.tsx";
import { useDocumentsAvailable } from "../documents/useDocumentsAvailable.ts";
import { useMcpAvailable } from "../chat/mcpAvailable.ts";
import PlusMenu from "../chat/PlusMenu.tsx";
import { defaultSwitches, type Switches } from "../chat/switches.ts";
import ReasoningPicker, { type ReasoningLevel } from "../chat/ReasoningPicker.tsx";
import TreePanel from "../chat/TreePanel.tsx";
import { cn } from "../components/ui/cn.ts";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import type { Attachment } from "../api/attachments.ts";
import { conversationPath, homePath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";


/** Distance (px) from the bottom under which the thread follows the answer being written. */
const FOLLOW_MARGIN = 80;

/** Time (ms) a message found by the search stays outlined. */
const FOUND_TIME = 2500;

/** An existing conversation (/w/:workspaceId/c/:conversationId). Each conversation gets a fresh view, so a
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
  const { user } = useAuth();
  const commands = useCommands();
  const dictationStatus = useDictationStatus();
  const mcpAvailable = useMcpAvailable();
  // The switches of the menu « + »: what the user flipped here, sent (and saved) with the next
  // message; the others show the conversation's saved choice.
  const [flipped, setFlipped] = useState<Partial<Switches>>({});
  // Reasoning level (step 32d): the conversation's saved level until the user changes it.
  const [levelChoice, setLevel] = useState<ReasoningLevel | null>(null);
  // Artifact shown in the side panel (step 35), for this conversation only.
  const [panel, setPanel] = useState<(ArtifactPanelState & { conversation: string }) | null>(null);
  const shownArtifact = panel?.conversation === id ? panel : null;
  const confirmLeave = useConfirmLeave();
  const panelControl = useMemo(
    () => ({
      shown: shownArtifact,
      open: (artifactId: string, version: number | null) =>
        confirmLeave(() => setPanel({ conversation: id, id: artifactId, version })),
      ask: (artifactId: string) => composerRef.current?.mention(`@${artifactId}`),
    }),
    [shownArtifact, id, confirmLeave],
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
  const choice = useModelChoice(lastModel, null, {
    personaId: query.data?.persona_id,
    workspaceId: query.data?.workspace_id,
  });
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
  const { workspaceId } = useParams();
  const { active, workspaces } = useWorkspaces();
  // The address always names the workspace the conversation is in (step 41): short or old
  // addresses are completed, and the page follows a conversation that was just moved.
  const ownWorkspace = query.data?.workspace_id;
  useEffect(() => {
    if (ownWorkspace && ownWorkspace !== workspaceId)
      void navigate(conversationPath(ownWorkspace, id), { replace: true });
  }, [ownWorkspace, workspaceId, id, navigate]);
  const [treeOpen, setTreeOpen] = useState(false);
  const treeWidth = treeOpen ? TREE_WIDTH : 0;
  useSidebarRoom(shownArtifact ? CONVERSATION_MIN + PANEL_DEFAULT + treeWidth : 0);
  const duplicate = useMutation({
    mutationFn: (messageId: number) => duplicateConversation(id, messageId),
    onSuccess: (copy) => {
      queryClient.setQueryData(conversationKeys.detail(copy.id), copy);
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list, exact: true });
      notify({ title: t("page.copy_created"), description: copy.title, tone: "success" });
      navigate(conversationPath(copy.workspace_id ?? workspaceId, copy.id));
    },
    onError: (error: Error) =>
      notify({ title: t("page.copy_failed"), description: error.message, tone: "error" }),
  });
  const activeIds = new Set((query.data?.messages ?? []).map((m) => m.id));
  const busy = !!live || switchVariant.isPending || duplicate.isPending;

  const level: ReasoningLevel = levelChoice ?? query.data?.reasoning_level ?? "auto";
  const closePanel = useCallback(() => setPanel(null), []);
  const documentsAvailable = useDocumentsAvailable(query.data?.workspace_id);
  const workspace = workspaces.find((w) => w.id === ownWorkspace);
  const defaults = defaultSwitches(workspace);
  const switches: Switches = query.data
    ? {
        mcp: query.data.mcp_enabled ?? false,
        artifacts: query.data.artifacts_enabled ?? true,
        visuals: query.data.visuals_enabled ?? true,
        cards: query.data.cards_enabled ?? true,
        documents: query.data.documents_enabled ?? true,
        autofix: query.data.autofix_enabled ?? true,
        ...flipped,
      }
    : { ...defaults, ...flipped };
  function sharedFields(): {
    persona_id?: string | null;
    mcp_tools?: boolean;
    reasoning_level?: ReasoningLevel;
    artifacts?: boolean;
    visuals?: boolean;
    cards?: boolean;
    documents?: boolean;
    autofix?: boolean;
    open_artifact?: string;
  } {
    return {
      ...choice.personaField, // step 42
      ...(mcpAvailable ? { mcp_tools: switches.mcp } : {}),
      ...(levelChoice !== null ? { reasoning_level: levelChoice } : {}),
      artifacts: flipped.artifacts,
      visuals: flipped.visuals,
      cards: flipped.cards,
      documents: flipped.documents,
      autofix: flipped.autofix,
      // Step 38: the model gets the latest version of the artifact open in the panel.
      ...(shownArtifact ? { open_artifact: shownArtifact.id } : {}),
    };
  }

  function edit(message: Message, text: string, attachments: Attachment[]) {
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
          ...sharedFields(),
          content: text,
          provider_id: model.provider_id,
          model: model.model_id,
          parent_id: message.parent_id,
          ...(attachments.length ? { attachment_ids: attachments.map((a) => a.id) } : {}),
        },
        siblingIds: message.sibling_ids,
        attachments,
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
        ...sharedFields(),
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

  // Opened from the search (step 69): shows the message found, after moving to its branch when
  // it is on another one. Then forgets it, so reloading the page does not come back to it.
  const location = useLocation();
  const wanted = (location.state as { message?: number } | null)?.message;
  const [found, setFound] = useState<number | null>(null);
  const askedRef = useRef<number | null>(null);
  const saved = query.data?.messages;
  const streamed = !!live;
  const showBranch = switchVariant.mutate;
  useLayoutEffect(() => {
    const area = scrollRef.current;
    if (wanted === undefined || !saved || !area) return;
    const element = area.querySelector<HTMLElement>(`[data-message-id="${wanted}"]`);
    if (element) {
      followRef.current = false;
      area.scrollTop += element.getBoundingClientRect().top - area.getBoundingClientRect().top - 24;
      askedRef.current = null;
      setFound(wanted);
      void navigate(location.pathname, { replace: true, state: null });
    } else if (!streamed && askedRef.current !== wanted) {
      askedRef.current = wanted;
      showBranch(wanted);
    }
  }, [wanted, saved, streamed, showBranch, navigate, location.pathname]);
  useEffect(() => {
    if (found === null) return;
    const timer = setTimeout(() => setFound(null), FOUND_TIME);
    return () => clearTimeout(timer);
  }, [found]);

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
        ...sharedFields(),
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
        <Link to={homePath(active?.id)} className="mt-6 inline-block text-accent underline-offset-4 hover:underline">
          {t("page.start_new")}
        </Link>
      </main>
    );
  }

  return (
    <main className="relative flex h-full">
      <DropZone
        onFiles={(files) => composerRef.current?.addFiles(files)}
        hint={t("page.drop_hint", { max: MAX_FILE_MB })}
        className="flex min-w-0 flex-1 flex-col"
      >
      <ConversationHeader
        key={id}
        conversation={query.data}
        choice={choice}
        tree={{ open: treeOpen, toggle: () => setTreeOpen((open) => !open) }}
      />
      <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto px-4" data-scroll-area>
        <div className="mx-auto max-w-reading space-y-5 py-6">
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
            <div
              key={message.id}
              data-message-id={message.id}
              className={cn(
                "rounded-lg outline-2 outline-offset-8 transition-[outline-color] duration-500",
                message.id === found ? "outline-accent" : "outline-transparent",
              )}
            >
            <MessageView
              message={message}
              last={index === messages.length - 1}
              onSelectVariant={(messageId) => switchVariant.mutate(messageId)}
              onRegenerate={choice.selected ? regenerate : undefined}
              onEdit={choice.selected ? edit : undefined}
              onDuplicate={(messageId) => duplicate.mutate(messageId)}
              busy={busy}
            />
            </div>
          ))}
          </VisualContext.Provider>
          </ArtifactsContext.Provider>
          </ArtifactPanelContext.Provider>
        </div>
      </div>
      <div className="shrink-0 px-4 pb-4">
        {/* Kept while an answer is written: its stop button is there. */}
        {choice.none && !streaming ? (
          <NoModelCard onRetry={choice.retry} retrying={choice.retrying} className="mx-auto max-w-reading" />
        ) : (
          <>
            {choice.unavailable && (
              <p
                role="alert"
                className="mx-auto mb-2 flex max-w-reading items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning"
              >
                <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
                {choice.persona
                  ? t("page.persona_gone", { name: choice.unavailable })
                  : t("page.model_gone", { model: choice.unavailable })}
              </p>
            )}
            <Composer
              key={id}
              draftKey={user ? draftKey(user.id, id) : undefined}
              ref={composerRef}
              onSend={onSend}
              commands={commands}
              dictationStatus={dictationStatus}
              allowFiles
              contextLength={choice.selected?.context_length}
              model={choice.selected}
              imageWarning={imageWarning(choice.selected)}
              videoWarning={videoWarning(choice.selected)}
              streaming={streaming}
              sendBlocked={streams.isStreaming(id)}
              onStop={() => streams.stop(id)}
              disabled={!choice.selected}
              menu={(actions) => (
                <PlusMenu
                  {...actions}
                  model={choice.selected}
                  rules={[workspace, choice.persona]}
                  workspaceId={ownWorkspace ?? undefined}
                  switches={switches}
                  defaults={defaults}
                  onSwitch={(name, on) => setFlipped((now) => ({ ...now, [name]: on }))}
                  mcpAvailable={mcpAvailable}
                  documentsAvailable={documentsAvailable}
                />
              )}
              reasoning={<ReasoningPicker level={level} onChange={setLevel} />}
              className="mx-auto max-w-reading"
            />
          </>
        )}
      </div>
      </DropZone>
      {shownArtifact && (
        <ArtifactPanel
          key={shownArtifact.id}
          shown={shownArtifact}
          onVersion={(version) => setPanel({ ...shownArtifact, version })}
          onClose={closePanel}
          reserved={treeWidth}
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
