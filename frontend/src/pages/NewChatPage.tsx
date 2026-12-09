import { useTranslation } from "react-i18next";
import { MAX_FILE_MB } from "../api/attachments.ts";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { createConversation } from "../api/chat.ts";
import { conversationKeys } from "../api/conversations.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { useChatStreams } from "../chat/chatStreamsContext.ts";
import Composer, { type ComposerHandle } from "../chat/Composer.tsx";
import DropZone from "../chat/DropZone.tsx";
import { titleFrom } from "../chat/liveMessages.ts";
import { imageWarning, useModelChoice, videoWarning } from "../chat/modelChoice.ts";
import ModelPicker from "../chat/ModelPicker.tsx";
import { useMcpAvailable } from "../chat/mcpAvailable.ts";
import ToolsButton from "../chat/ToolsButton.tsx";
import ReasoningPicker, { type ReasoningLevel } from "../chat/ReasoningPicker.tsx";
import ModelSettingsButton from "../chat/ModelSettingsButton.tsx";
import Logo from "../components/Logo.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import type { Attachment } from "../api/attachments.ts";
import { pickSplash } from "./splash.ts";


function firstName(displayName: string | undefined) {
  return displayName?.trim().split(/\s+/)[0] ?? "";
}

/** Welcome screen of a new conversation. The conversation is created with the first message,
 * then the page moves to it while the answer is written. */
export default function NewChatPage() {
  const { t } = useTranslation("chat");
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const streams = useChatStreams();
  const notify = useToast();
  const choice = useModelChoice();
  const name = firstName(user?.display_name);
  const composerRef = useRef<ComposerHandle>(null);
  // A new line each time the page opens (like a game's title screen), stable while it stays open.
  const [splash] = useState(() => pickSplash(new Date(), name));
  const mcpAvailable = useMcpAvailable();
  // MCP tools attributed to the model are offered by default; the switch turns them off for
  // this conversation.
  const [mcpTools, setMcpTools] = useState(true);
  const [level, setLevel] = useState<ReasoningLevel>("auto");
  // « Artefacts » (step 34): on by default, saved with the conversation at its first message.
  const [artifacts, setArtifacts] = useState(true);
  // « Visuels » (step 36a): the same.
  const [visuals, setVisuals] = useState(true);
  // « Cartes » (step 39a): the same.
  const [cards, setCards] = useState(true);
  // « Corriger automatiquement » (step 36b): the same.
  const [autofix, setAutofix] = useState(true);

  function onSend(text: string, attachments: Attachment[]) {
    const model = choice.selected;
    if (!model) {
      notify({ title: t("page.choose_model_first"), tone: "error" });
      return false;
    }
    const title = titleFrom(text) || attachments[0]?.filename || "Fichier";
    createConversation(title, true)
      .then((conversation) => {
        void streams.send(
          conversation.id,
          {
            content: text,
            provider_id: model.provider_id,
            model: model.model_id,
            ...(attachments.length ? { attachment_ids: attachments.map((a) => a.id) } : {}),
            ...(mcpAvailable ? { mcp_tools: mcpTools } : {}),
            ...(level !== "auto" ? { reasoning_level: level } : {}),
            artifacts,
            visuals,
            cards,
            autofix,
          },
          model.provider_name,
          attachments,
        );
        void queryClient.invalidateQueries({ queryKey: conversationKeys.list, exact: true });
        navigate(`/c/${conversation.id}`);
      })
      .catch((error: Error) => {
        notify({ title: t("page.create_failed"), description: error.message, tone: "error" });
      });
  }

  return (
    <DropZone
      onFiles={(files) => composerRef.current?.addFiles(files)}
      hint={t("page.drop_hint", { max: MAX_FILE_MB })}
      className="flex min-h-full flex-col"
    >
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-reading space-y-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <Logo size={44} withName={false} />
          <h1 className="text-3xl font-medium tracking-tight text-balance" data-testid="splash">
            {splash}
          </h1>
        </div>
        <Composer
          ref={composerRef}
          onSend={onSend}
          allowFiles
          contextLength={choice.selected?.context_length}
          model={choice.selected}
          imageWarning={imageWarning(choice.selected)}
          videoWarning={videoWarning(choice.selected)}
          autoFocus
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
                artifactsOn={artifacts}
                onArtifactsChange={setArtifacts}
                visualsOn={visuals}
                onVisualsChange={setVisuals}
                cardsOn={cards}
                onCardsChange={setCards}
                autofixOn={autofix}
                onAutofixChange={setAutofix}
              />
            </>
          }
        />
        <p className="text-center text-xs text-fg-muted">
          {t("page.keys_hint")}
        </p>
      </div>
    </main>
    </DropZone>
  );
}
