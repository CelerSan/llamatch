import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calculator,
  ChevronRight,
  Globe,
  Plug,
  Shapes,
  LayoutList,
  Sparkles,
  WandSparkles,
  Wrench,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type { AvailableModel } from "../api/chat.ts";
import {
  modelSettingsKey,
  saveMySettings,
  type SettingsForModel,
} from "../api/modelSettings.ts";
import { listUsableTools, USABLE_TOOLS_KEY } from "../api/tools.ts";
import { cn } from "../components/ui/cn.ts";
import Switch from "../components/ui/Switch.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import ComposerPanel from "./ComposerPanel.tsx";
import ComposerPill from "./ComposerPill.tsx";
import type { ChecklistTool } from "./ToolChecklist.tsx";
import { useModelSettings } from "./useModelSettings.ts";

const ICONS: Record<string, ReactNode> = {
  browser: <Globe size={16} aria-hidden />,
  demo: <Calculator size={16} aria-hidden />,
  mcp: <Plug size={16} aria-hidden />,
};

type Group = { name: string; category: string; tools: ChecklistTool[] };

/** The tools the user may switch, by group; groups whose tools were all taken away by an
 * administrator are left out. */
function groupsOf(tools: ChecklistTool[], byAdmin: Set<string>): Group[] {
  const groups = new Map<string, Group>();
  for (const tool of tools) {
    if (byAdmin.has(tool.name)) continue;
    const name = tool.group ?? "Outils";
    const group = groups.get(name) ?? {
      name,
      category: tool.category ?? "",
      tools: [],
    };
    group.tools.push(tool);
    groups.set(name, group);
  }
  return [...groups.values()];
}

function GroupRow({
  group,
  excluded,
  muted,
  disabled,
  onChange,
}: {
  group: Group;
  excluded: Set<string>;
  /** MCP tools while « Outils MCP » is off: kept, but not offered in this conversation. */
  muted: boolean;
  disabled: boolean;
  onChange: (names: string[], on: boolean) => void;
}) {
  const { t } = useTranslation(["chat", "common"]);
  const [open, setOpen] = useState(false);
  const names = group.tools.map((t) => t.name);
  const checked = names.filter((n) => !excluded.has(n)).length;
  const listId = `tools-${group.name.replace(/\W+/g, "-")}`;
  return (
    <li className={cn("rounded-lg", open && "bg-surface-muted")}>
      <div className="flex items-center gap-2 py-1 pr-3 pl-1">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t("tools.group_detail", { group: group.name })}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-sm hover:bg-surface-hover",
            muted ? "text-fg-muted" : "text-fg",
          )}
        >
          <ChevronRight
            size={14}
            aria-hidden
            className={cn(
              "shrink-0 text-fg-muted transition-transform",
              open && "rotate-90",
            )}
          />
          <span className="shrink-0 text-fg-muted">
            {ICONS[group.category] ?? <Wrench size={16} aria-hidden />}
          </span>
          <span className="min-w-0 truncate font-medium">{group.name}</span>
          <span className="shrink-0 text-xs text-fg-muted tabular-nums">
            {checked}/{names.length}
          </span>
        </button>
        <Switch
          label={
            <span className="sr-only">
              {t("tools.group_switch", { group: group.name })}
            </span>
          }
          checked={checked > 0}
          disabled={disabled}
          onCheckedChange={(on) => onChange(names, on)}
          className="shrink-0 gap-0"
        />
      </div>
      {open && (
        <ul id={listId} className="space-y-0.5 px-2 pb-2">
          {group.tools.map((tool) => {
            const label = tool.label ?? tool.name;
            return (
              <li key={tool.name}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-surface-hover has-disabled:cursor-not-allowed has-disabled:opacity-60">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-accent"
                    checked={!excluded.has(tool.name)}
                    disabled={disabled}
                    onChange={(event) =>
                      onChange([tool.name], event.target.checked)
                    }
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-fg">
                      {label}
                    </span>
                    {tool.description && (
                      <span
                        className="block line-clamp-1 text-xs text-fg-muted"
                        title={tool.description}
                      >
                        {tool.description}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/**
 * « Outils » pill of the composer: the « Artefacts » switch (step 34), the « Visuels »
 * switch (step 36a) and the « Outils MCP »
 * switch (step 32c) of the conversation, and the tools the user gives this model (complement
 * of step 32b), saved as soon as changed.
 */
export default function ToolsButton({
  model,
  mcpAvailable,
  mcpOn,
  onMcpChange,
  artifactsOn,
  onArtifactsChange,
  visualsOn,
  onVisualsChange,
  cardsOn,
  onCardsChange,
  autofixOn,
  onAutofixChange,
}: {
  model: AvailableModel | null;
  mcpAvailable: boolean;
  mcpOn: boolean;
  onMcpChange: (on: boolean) => void;
  artifactsOn: boolean;
  onArtifactsChange: (on: boolean) => void;
  visualsOn: boolean;
  onVisualsChange: (on: boolean) => void;
  cardsOn: boolean;
  onCardsChange: (on: boolean) => void;
  autofixOn: boolean;
  onAutofixChange: (on: boolean) => void;
}) {
  const { t } = useTranslation(["chat", "common"]);
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const notify = useToast();
  const settings = useModelSettings(model);
  const toolsOn = !!settings.data?.defaults.tools_enabled;
  const tools = useQuery({
    queryKey: USABLE_TOOLS_KEY,
    queryFn: listUsableTools,
    enabled: toolsOn,
  });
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
    onSuccess: (saved, _excluded, context) =>
      queryClient.setQueryData(context.key, saved),
    onError: (error: Error, _excluded, context) => {
      if (context?.previous)
        queryClient.setQueryData(context.key, context.previous);
      notify({
        title: t("tools.save_failed"),
        description: error.message,
        tone: "error",
      });
    },
  });

  if (!model) return null;
  const byAdmin = new Set(settings.data?.defaults.excluded_tools ?? []);
  const excluded = new Set(settings.data?.mine.excluded_tools ?? []);
  const groups = toolsOn ? groupsOf(tools.data ?? [], byAdmin) : [];
  const offered = groups.some(
    (g) =>
      (g.category !== "mcp" || mcpOn) &&
      g.tools.some((t) => !excluded.has(t.name)),
  );

  function change(names: string[], on: boolean) {
    const next = new Set(excluded);
    for (const name of names) {
      if (on) next.delete(name);
      else next.add(name);
    }
    save.mutate([...next].filter((name) => !byAdmin.has(name)).sort());
  }

  return (
    <ComposerPanel
      title={t("tools.title")}
      description={t("tools.description")}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <ComposerPill
          aria-label={t("tools.title")}
          icon={<Wrench aria-hidden />}
          label={t("tools.title")}
          active={offered || (!toolsOn && mcpOn)}
        />
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <Shapes
              size={16}
              aria-hidden
              className="mt-0.5 shrink-0 text-fg-muted"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">
                {t("tools.artifacts")}
              </p>
              <p className="text-xs text-fg-muted">
                {t("tools.artifacts_scope")}
              </p>
            </div>
          </div>
          <Switch
            label={<span className="sr-only">{t("tools.artifacts")}</span>}
            checked={artifactsOn}
            onCheckedChange={onArtifactsChange}
            className="shrink-0 gap-0"
          />
        </div>
        {artifactsOn && (
          <div className="ml-6 flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2.5">
            <div className="flex min-w-0 items-start gap-2.5">
              <WandSparkles
                size={16}
                aria-hidden
                className="mt-0.5 shrink-0 text-fg-muted"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">
                  {t("tools.autofix")}
                </p>
                <p className="text-xs text-fg-muted">
                  {t("tools.autofix_scope")}
                </p>
              </div>
            </div>
            <Switch
              label={<span className="sr-only">{t("tools.autofix")}</span>}
              checked={autofixOn}
              onCheckedChange={onAutofixChange}
              className="shrink-0 gap-0"
            />
          </div>
        )}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <Sparkles
              size={16}
              aria-hidden
              className="mt-0.5 shrink-0 text-fg-muted"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">
                {t("tools.visuals")}
              </p>
              <p className="text-xs text-fg-muted">
                {t("tools.visuals_scope")}
              </p>
            </div>
          </div>
          <Switch
            label={<span className="sr-only">{t("tools.visuals")}</span>}
            checked={visualsOn}
            onCheckedChange={onVisualsChange}
            className="shrink-0 gap-0"
          />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <LayoutList
              size={16}
              aria-hidden
              className="mt-0.5 shrink-0 text-fg-muted"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">{t("tools.cards")}</p>
              <p className="text-xs text-fg-muted">{t("tools.cards_scope")}</p>
            </div>
          </div>
          <Switch
            label={<span className="sr-only">{t("tools.cards")}</span>}
            checked={cardsOn}
            onCheckedChange={onCardsChange}
            className="shrink-0 gap-0"
          />
        </div>
        {mcpAvailable && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">{t("tools.mcp")}</p>
              <p className="text-xs text-fg-muted">{t("tools.mcp_scope")}</p>
            </div>
            <Switch
              label={<span className="sr-only">{t("tools.mcp")}</span>}
              checked={mcpOn}
              onCheckedChange={onMcpChange}
              className="shrink-0 gap-0"
            />
          </div>
        )}
        {!toolsOn && settings.data && (
          <p className="text-sm text-fg-muted">
            {t("tools.model_without_tools")}
          </p>
        )}
        {toolsOn && tools.isPending && (
          <p className="text-sm text-fg-muted">{t("common:loading")}</p>
        )}
        {toolsOn && tools.data && groups.length === 0 && (
          <p className="text-sm text-fg-muted">{t("tools.none")}</p>
        )}
        {groups.length > 0 && (
          <ul aria-label={t("tools.assigned")} className="space-y-0.5">
            {groups.map((group) => (
              <GroupRow
                key={group.name}
                group={group}
                excluded={excluded}
                muted={group.category === "mcp" && !mcpOn}
                disabled={save.isPending}
                onChange={change}
              />
            ))}
          </ul>
        )}
      </div>
    </ComposerPanel>
  );
}
