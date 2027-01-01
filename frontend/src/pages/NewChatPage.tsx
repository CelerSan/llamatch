import { useTranslation } from "react-i18next";
import { MAX_FILE_MB } from "../api/attachments.ts";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { createConversation } from "../api/chat.ts";
import { conversationKeys } from "../api/conversations.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { useChatStreams } from "../chat/chatStreamsContext.ts";
import { useCommands } from "../commands/useCommands.ts";
import { useDictationStatus } from "../dictation/useDictationStatus.ts";
import Composer, { type ComposerHandle } from "../chat/Composer.tsx";
import DropZone from "../chat/DropZone.tsx";
import { titleFrom } from "../chat/liveMessages.ts";
import { imageWarning, useModelChoice, videoWarning } from "../chat/modelChoice.ts";
import ModelPicker from "../chat/ModelPicker.tsx";
import NoModelCard from "../chat/NoModelCard.tsx";
import { useDocumentsAvailable } from "../documents/useDocumentsAvailable.ts";
import { useMcpAvailable } from "../chat/mcpAvailable.ts";
import { draftKey } from "../chat/messageDrafts.ts";
import PlusMenu from "../chat/PlusMenu.tsx";
import { defaultSwitches } from "../chat/switches.ts";
import ReasoningPicker, { type ReasoningLevel } from "../chat/ReasoningPicker.tsx";
import PageHeader from "../layout/PageHeader.tsx";
import Logo from "../components/Logo.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import type { Attachment } from "../api/attachments.ts";
import type { Workspace } from "../api/workspaces.ts";
import { conversationPath } from "../workspaces/paths.ts";
import { pickSplash } from "./splash.ts";


function firstName(displayName: string | undefined) {
  return displayName?.trim().split(/\s+/)[0] ?? "";
}

/** Welcome screen of a new conversation, with the default model and switches of its workspace
 * (step 41). The conversation is created with the first message,
 * then the page moves to it while the answer is written. */
export default function NewChatPage({ workspace }: { workspace?: Workspace }) {
  const { t } = useTranslation("chat");
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const streams = useChatStreams();
  const notify = useToast();
  const favorite = workspace?.default_model;
  const choice = useModelChoice(
    null,
    favorite && { provider_id: favorite.provider_id, model_id: favorite.model },
    { personaId: workspace?.default_persona_id, workspaceId: workspace?.id },
  );
  const name = firstName(user?.display_name);
  const composerRef = useRef<ComposerHandle>(null);
  const commands = useCommands();
  const dictationStatus = useDictationStatus();
  // A new line each time the page opens (like a game's title screen), stable while it stays open.
  const [splash] = useState(() => pickSplash(new Date(), name));
  const mcpAvailable = useMcpAvailable();
  const documentsAvailable = useDocumentsAvailable(workspace?.id);
  const [level, setLevel] = useState<ReasoningLevel>("auto");
  // The switches of the menu « + »: those of the workspace, saved with the conversation at its
  // first message.
  const defaults = defaultSwitches(workspace);
  const [switches, setSwitches] = useState(defaults);

  function onSend(text: string, attachments: Attachment[]) {
    const model = choice.selected;
    if (!model) {
      notify({ title: t("page.choose_model_first"), tone: "error" });
      return false;
    }
    const title = titleFrom(text) || attachments[0]?.filename || "Fichier";
    createConversation(title, true, workspace?.id)
      .then((conversation) => {
        void streams.send(
          conversation.id,
          {
            content: text,
            provider_id: model.provider_id,
            model: model.model_id,
            ...choice.personaField,
            ...(attachments.length ? { attachment_ids: attachments.map((a) => a.id) } : {}),
            ...(mcpAvailable ? { mcp_tools: switches.mcp } : {}),
            ...(level !== "auto" ? { reasoning_level: level } : {}),
            artifacts: switches.artifacts,
            visuals: switches.visuals,
            cards: switches.cards,
            ...(documentsAvailable ? { documents: switches.documents } : {}),
            autofix: switches.autofix,
          },
          model.provider_name,
          attachments,
        );
        void queryClient.invalidateQueries({ queryKey: conversationKeys.list, exact: true });
        navigate(conversationPath(workspace?.id, conversation.id));
      })
      .catch((error: Error) => {
        composerRef.current?.restore(text);
        notify({ title: t("page.create_failed"), description: error.message, tone: "error" });
      });
  }

  return (
    <DropZone
      onFiles={(files) => composerRef.current?.addFiles(files)}
      hint={t("page.drop_hint", { max: MAX_FILE_MB })}
      className="flex min-h-full flex-col"
    >
    <PageHeader>
      <ModelPicker choice={choice} />
    </PageHeader>
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-reading space-y-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <Logo size={44} withName={false} />
          <h1 className="text-3xl font-medium tracking-tight text-balance" data-testid="splash">
            {splash}
          </h1>
        </div>
        {choice.none ? (
          <NoModelCard onRetry={choice.retry} retrying={choice.retrying} />
        ) : (
          <>
            <Composer
              key={workspace?.id}
              draftKey={user ? draftKey(user.id, `new.${workspace?.id ?? ""}`) : undefined}
              ref={composerRef}
              onSend={onSend}
              commands={commands}
              dictationStatus={dictationStatus}
              allowFiles
              contextLength={choice.selected?.context_length}
              model={choice.selected}
              imageWarning={imageWarning(choice.selected)}
              videoWarning={videoWarning(choice.selected)}
              autoFocus
              disabled={!choice.selected}
              menu={(actions) => (
                <PlusMenu
                  {...actions}
                  model={choice.selected}
                  rules={[workspace, choice.persona]}
                  workspaceId={workspace?.id}
                  switches={switches}
                  defaults={defaults}
                  onSwitch={(name, on) => setSwitches((now) => ({ ...now, [name]: on }))}
                  mcpAvailable={mcpAvailable}
                  documentsAvailable={documentsAvailable}
                />
              )}
              reasoning={<ReasoningPicker level={level} onChange={setLevel} />}
            />
            <p className="text-center text-xs text-fg-muted">
              {t("page.keys_hint")}
            </p>
          </>
        )}
      </div>
    </main>
    </DropZone>
  );
}
