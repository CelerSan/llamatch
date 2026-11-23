import i18n from "../i18n/index.ts";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type AvailableModel, getDefaultModel, listModels, type ModelRef } from "../api/chat.ts";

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
 * - In a new conversation: the last model chosen in this browser, else the default model
 *   chosen by an administrator, else the first favourite, else the first available one —
 *   never a hidden model (step 30).
 * Choosing a model is remembered in this browser.
 */
export function useModelChoice(conversationModel?: ModelRef | null) {
  const models = useQuery({ queryKey: ["models"], queryFn: listModels });
  const fallback = useQuery({ queryKey: ["models", "default"], queryFn: getDefaultModel });
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const [storedKey] = useState(loadLastModel);

  const list = models.data ?? [];
  const byKey = new Map(list.map((m) => [modelKey(m), m]));
  let key: string | null = chosenKey;
  if (key === null && conversationModel) key = modelKey(conversationModel);
  if (key === null) {
    const defaultKey = fallback.data ? modelKey(fallback.data) : null;
    key =
      [storedKey, defaultKey].find((k) => k !== null && byKey.has(k) && !byKey.get(k)?.hidden) ??
      null;
    const offered = list.filter((m) => !m.hidden);
    const first = offered.find((m) => m.favorite) ?? offered[0];
    key ??= first ? modelKey(first) : null;
  }
  const selected = (key && byKey.get(key)) || null;
  const unavailable =
    models.isSuccess && key !== null && !selected && conversationModel && chosenKey === null
      ? conversationModel.model_id
      : null;

  return {
    models: list,
    selected,
    /** Name of the conversation's model when it can no longer be used. */
    unavailable,
    isLoading: models.isPending,
    error: models.error,
    choose(next: string) {
      setChosenKey(next);
      saveLastModel(next);
    },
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
