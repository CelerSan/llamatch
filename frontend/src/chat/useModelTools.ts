import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { AvailableModel } from "../api/chat.ts";
import { modelSettingsKey, saveMySettings, type SettingsForModel } from "../api/modelSettings.ts";
import { isOffered, listUsableTools, type ToolRules, USABLE_TOOLS_KEY } from "../api/tools.ts";
import { useToast } from "../components/ui/toastContext.ts";
import type { ChecklistTool } from "./ToolChecklist.tsx";
import { useModelSettings } from "./useModelSettings.ts";

export type ToolGroup = { name: string; category: string; tools: ChecklistTool[] };

/** The tools the user may switch, by group; groups whose tools were all taken away by an
 * administrator are left out. */
function groupsOf(tools: ChecklistTool[], byAdmin: Set<string>): ToolGroup[] {
  const groups = new Map<string, ToolGroup>();
  for (const tool of tools) {
    if (byAdmin.has(tool.name)) continue;
    const name = tool.group ?? "Outils";
    const group = groups.get(name) ?? { name, category: tool.category ?? "", tools: [] };
    group.tools.push(tool);
    groups.set(name, group);
  }
  return [...groups.values()];
}

/** The tools the user gives a model, one by one (complement of step 32b): for all their
 * conversations with it, saved as soon as changed.
 * `rules`: of the workspace, and of the persona that answers (step 60). */
export function useModelTools(model: AvailableModel | null, rules: (ToolRules | null | undefined)[]) {
  const { t } = useTranslation("chat");
  const queryClient = useQueryClient();
  const notify = useToast();
  const settings = useModelSettings(model);
  const enabled = !!settings.data?.defaults.tools_enabled;
  const tools = useQuery({ queryKey: USABLE_TOOLS_KEY, queryFn: listUsableTools, enabled });
  const save = useMutation({
    mutationFn: (excluded: string[]) => {
      const mine = settings.data!.mine;
      return saveMySettings(model!.provider_id, model!.model_id, {
        temperature: mine.temperature,
        system_prompt: mine.system_prompt,
        excluded_tools: excluded,
      });
    },
    onMutate: (excluded) => {
      // Shown at once; put back if the server refuses.
      const key = modelSettingsKey(model!.provider_id, model!.model_id);
      const previous = queryClient.getQueryData<SettingsForModel>(key);
      if (previous)
        queryClient.setQueryData<SettingsForModel>(key, {
          ...previous,
          mine: { ...previous.mine, excluded_tools: excluded },
        });
      return { key, previous };
    },
    onSuccess: (saved, _excluded, context) => queryClient.setQueryData(context.key, saved),
    onError: (error: Error, _excluded, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous);
      notify({ title: t("tools.save_failed"), description: error.message, tone: "error" });
    },
  });

  const byAdmin = new Set(settings.data?.defaults.excluded_tools ?? []);
  const excluded = new Set(settings.data?.mine.excluded_tools ?? []);
  const groups = enabled
    ? groupsOf((tools.data ?? []).filter((tool) => isOffered(tool.name, rules)), byAdmin)
    : [];

  return {
    /** The model's settings are known. */
    known: !!settings.data,
    /** The model may use tools (administrator's choice). */
    enabled,
    loading: enabled && tools.isPending,
    loaded: enabled && !!tools.data,
    groups,
    excluded,
    /** Those the user took away, among the tools shown here. */
    removed: groups.flatMap((g) => g.tools.map((tool) => tool.name)).filter((name) => excluded.has(name)),
    saving: save.isPending,
    change(names: string[], on: boolean) {
      const next = new Set(excluded);
      for (const name of names) {
        if (on) next.delete(name);
        else next.add(name);
      }
      save.mutate([...next].filter((name) => !byAdmin.has(name)).sort());
    },
  };
}
