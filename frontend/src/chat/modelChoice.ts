import i18n from "../i18n/index.ts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type AvailableModel, getDefaultModel, listModels, type ModelRef } from "../api/chat.ts";
import { listPersonas, type Persona, PERSONAS_KEY } from "../api/personas.ts";

const KEY = "llamatch.last-model";

export function modelKey(model: Pick<AvailableModel, "provider_id" | "model_id">) {
  return `${model.provider_id}::${model.model_id}`;
}

function loadLastModel(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function saveLastModel(key: string) {
  try {
    window.localStorage.setItem(KEY, key);
  } catch {
    // Storage unavailable: the choice is not remembered.
  }
}

/**
 * The model used to send the next message.
 * - In an existing conversation (`conversationModel`): its last model, even if it is no longer
 *   available — then `unavailable` names it and sending is blocked until another is chosen.
 * - In a new conversation: the default model of its workspace (`workspaceModel`, step 41), else
 *   the last model chosen in this browser, else the default model
 *   chosen by an administrator, else the first favourite, else the first available one —
 *   never a hidden model (step 30).
 * Choosing a model is remembered in this browser.
 *
 * A persona (step 42) takes the place of the model: `selected` is then its own model. The
 * conversation's persona, or the default one of the workspace for a new conversation, answers
 * until another persona or a model is chosen.
 */
export function useModelChoice(
  conversationModel?: ModelRef | null,
  workspaceModel?: ModelRef | null,
  { personaId, workspaceId }: { personaId?: string | null; workspaceId?: string } = {},
) {
  const models = useQuery({ queryKey: ["models"], queryFn: listModels });
  const fallback = useQuery({ queryKey: ["models", "default"], queryFn: getDefaultModel });
  const personaList = useQuery({ queryKey: PERSONAS_KEY, queryFn: listPersonas });
  // null: nothing chosen here yet; { id: null }: a model was chosen instead of a persona.
  const [chosenPersona, setChosenPersona] = useState<{ id: string | null } | null>(null);
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const [storedKey] = useState(loadLastModel);

  const list = models.data ?? [];
  const byKey = new Map(list.map((m) => [modelKey(m), m]));
  let key: string | null = chosenKey;
  if (key === null && conversationModel) key = modelKey(conversationModel);
  if (key === null) {
    const workspaceKey = workspaceModel ? modelKey(workspaceModel) : null;
    const defaultKey = fallback.data ? modelKey(fallback.data) : null;
    key =
      [workspaceKey, storedKey, defaultKey].find(
        (k) => k !== null && byKey.has(k) && !byKey.get(k)?.hidden,
      ) ?? null;
    const offered = list.filter((m) => !m.hidden);
    const first = offered.find((m) => m.favorite) ?? offered[0];
    key ??= first ? modelKey(first) : null;
  }
  const personas = (personaList.data ?? []).filter(
    (p) => p.workspace_id === null || p.workspace_id === workspaceId,
  );
  const wantedPersona = chosenPersona ? chosenPersona.id : personaId;
  const persona = personas.find((p) => p.id === wantedPersona) ?? null;
  if (persona) {
    key =
      persona.available && persona.provider_id !== null
        ? modelKey({ provider_id: persona.provider_id, model_id: persona.model })
        : null;
  }
  const selected = (key && byKey.get(key)) || (persona && key ? modelOf(persona) : null) || null;
  const unavailable =
    persona && !selected
      ? persona.name
      : models.isSuccess && key !== null && !selected && conversationModel && chosenKey === null
        ? conversationModel.model_id
        : null;

  // Nothing can be chosen at all (a list that could not be read is another matter).
  const none =
    models.isSuccess && !selected && !list.some((m) => !m.hidden) && !personas.some((p) => p.available);

  return {
    models: list,
    none,
    retry: () => void models.refetch(),
    retrying: models.isFetching,
    selected,
    /** The persona that answers, if any. */
    persona,
    /** Those offered in this workspace, by name. */
    personas,
    /** What to send with a message: null leaves the conversation's persona; nothing when none
     * is involved. */
    personaField: (persona || personaId ? { persona_id: persona?.id ?? null } : {}) as {
      persona_id?: string | null;
    },
    /** Name of the conversation's model when it can no longer be used. */
    unavailable,
    // The persona of the conversation is not known yet: never the model alone meanwhile.
    isLoading: models.isPending || (!!wantedPersona && personaList.isPending),
    error: models.error,
    choose(next: string) {
      setChosenPersona({ id: null });
      setChosenKey(next);
      saveLastModel(next);
    },
    choosePersona(next: Persona) {
      setChosenPersona({ id: next.id });
    },
  };
}

/** A model its server does not list (its list could not be read, for example): usable, but
 * nothing is known about it. */
function modelOf(persona: Persona): AvailableModel {
  return {
    provider_id: persona.provider_id!,
    provider_name: persona.provider_name ?? "",
    model_id: persona.model,
    supports_vision: false,
    supports_video: false,
    supports_audio: false,
    context_length: null,
    detected: { vision: null, video: null, audio: null, context_length: null },
  };
}

export type ModelChoice = ReturnType<typeof useModelChoice>;

/** Warning shown when images are added for a model not marked as reading them. */
export function imageWarning(model: { model_id: string; supports_vision: boolean } | null) {
  if (!model || model.supports_vision) return null;
  return i18n.t("chat:vision.unsupported", { model: model.model_id });
}

/** Warning shown when videos are added for a model that sees neither videos nor images. */
export function videoWarning(
  model: { model_id: string; supports_vision: boolean; supports_video: boolean } | null,
) {
  if (!model || model.supports_video || model.supports_vision) return null;
  return i18n.t("chat:vision.no_video", { model: model.model_id });
}
