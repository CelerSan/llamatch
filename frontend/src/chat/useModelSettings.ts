import { useQuery } from "@tanstack/react-query";
import type { AvailableModel } from "../api/chat.ts";
import { getModelSettings, modelSettingsKey } from "../api/modelSettings.ts";

/** The chosen model's settings (defaults and the user's own), read once per model: the
 * composer's pills show from them whether something is customised. */
export function useModelSettings(model: AvailableModel | null) {
  return useQuery({
    queryKey: model ? modelSettingsKey(model.provider_id, model.model_id) : ["model-settings"],
    queryFn: () => getModelSettings(model!.provider_id, model!.model_id),
    enabled: model !== null,
    staleTime: 30_000,
  });
}
