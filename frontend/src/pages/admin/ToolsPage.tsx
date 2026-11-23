import i18n, { currentLanguage } from "../../i18n/index.ts";

import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, ListChecks, Search } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useLayoutEffect, useRef, useState } from "react";
import { listTools, setToolMode, type ToolInfo, type ToolMode, TOOLS_KEY } from "../../api/tools.ts";
import Button from "../../components/ui/Button.tsx";
import { cn } from "../../components/ui/cn.ts";
import DropdownMenu from "../../components/ui/DropdownMenu.tsx";
import { fieldClass } from "../../components/ui/fieldStyles.ts";
import SegmentedControl, { type Segment } from "../../components/ui/SegmentedControl.tsx";
import { useToast } from "../../components/ui/toastContext.ts";

// Texts: admin:tools.modes.<mode>(_hint), admin:tools.filters.<filter>,
// admin:tools.categories.<category> — read at each render, in the current language.
const TONES: Record<ToolMode, Segment<ToolMode>["tone"]> = {
  confirm: "accent",
  auto: "warning",
  forbidden: "neutral",
};
const modeLabel = (mode: ToolMode) => i18n.t(`admin:tools.modes.${mode}`);
const modes = (): Segment<ToolMode>[] =>
  (["confirm", "auto", "forbidden"] as const).map((value) => ({
    value,
    label: modeLabel(value),
    hint: i18n.t(`admin:tools.modes.${value}_hint`),
    tone: TONES[value],
  }));

type Filter = ToolMode | "all";
const filters = (): Segment<Filter>[] =>
  (["all", "confirm", "auto", "forbidden"] as const).map((value) => ({
    value,
    label: i18n.t(`admin:tools.filters.${value}`),
    tone: "neutral",
  }));

const CATEGORIES = new Set(["browser", "demo", "mcp"]);

function groupsOf(tools: ToolInfo[]) {
  const groups = new Map<string, ToolInfo[]>();
  for (const tool of tools) {
    const key =
      tool.group ?? (CATEGORIES.has(tool.category) ? i18n.t(`admin:tools.categories.${tool.category}`) : tool.category);
    groups.set(key, [...(groups.get(key) ?? []), tool]);
  }
  return [...groups.entries()];
}

function matches(tool: ToolInfo, query: string, filter: Filter) {
  if (filter !== "all" && tool.mode !== filter) return false;
  if (!query) return true;
  const text = `${tool.label ?? ""} ${tool.name} ${tool.description}`.toLocaleLowerCase(currentLanguage());
  return text.includes(query);
}

/** Puts a saved tool back into the cached list. */
function useStoreTool() {
  const queryClient = useQueryClient();
  return (saved: ToolInfo) =>
    queryClient.setQueryData<ToolInfo[]>(TOOLS_KEY, (all) =>
      all?.map((t) => (t.name === saved.name ? saved : t)),
    );
}

/** The model's description, cut after two lines with « voir plus » when it is longer. */
function Description({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, text]);
  return (
    <div className="text-sm text-fg-muted">
      <p ref={ref} className={cn("break-words", !expanded && "line-clamp-2")}>
        {text}
      </p>
      {(overflows || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-0.5 rounded-sm text-xs font-medium text-accent-strong hover:underline"
        >
          {expanded ? "voir moins" : "voir plus"}
        </button>
      )}
    </div>
  );
}

function ToolRow({ tool, busy }: { tool: ToolInfo; busy: boolean }) {
  const { t } = useTranslation(["admin", "common"]);
  const store = useStoreTool();
  const notify = useToast();
  const save = useMutation({
    mutationFn: (mode: ToolMode) => setToolMode(tool.name, mode),
    onSuccess: (saved) => {
      store(saved);
      notify({ title: t("tools.mode_saved", { tool: saved.name }), tone: "success" });
    },
    onError: (error: Error) =>
      notify({ title: t("tools.change_refused"), description: error.message, tone: "error" }),
  });
  const forbidden = tool.mode === "forbidden";
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className={cn("text-sm font-medium", forbidden ? "text-fg-muted" : "text-fg")}>
            {tool.label ?? tool.name}
          </span>
          {tool.label && tool.label !== tool.name && (
            <span className="font-mono text-xs break-all text-fg-muted">{tool.name}</span>
          )}
        </div>
        <Description text={tool.description} />
      </div>
      <SegmentedControl
        label={t("tools.mode_of", { tool: tool.name })}
        value={tool.mode}
        options={modes()}
        disabled={save.isPending || busy}
        onChange={(mode) => mode !== tool.mode && save.mutate(mode)}
        className="self-start"
      />
    </li>
  );
}

function ToolGroup({
  name,
  tools,
  visible,
  open,
  onOpenChange,
}: {
  name: string;
  /** Every tool of the group (« appliquer à tout le groupe » changes them all). */
  tools: ToolInfo[];
  /** The ones kept by the search and the filter. */
  visible: ToolInfo[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const store = useStoreTool();
  const notify = useToast();
  const applyAll = useMutation({
    mutationFn: async (mode: ToolMode) => {
      const changed: ToolInfo[] = [];
      for (const tool of tools) {
        if (tool.mode === mode) continue;
        const saved = await setToolMode(tool.name, mode);
        store(saved);
        changed.push(saved);
      }
      return changed;
    },
    onSuccess: (changed, mode) =>
      notify({
        title:
          changed.length === 0
            ? t("tools.group_already", { group: name, mode: modeLabel(mode) })
            : t("tools.group_changed", { group: name, count: changed.length, mode: modeLabel(mode) }),
        tone: "success",
      }),
    onError: (error: Error) =>
      notify({ title: t("tools.change_refused"), description: error.message, tone: "error" }),
  });
  const count = tools.length;
  return (
    <Collapsible.Root asChild open={open} onOpenChange={onOpenChange}>
      <section aria-label={name} className="group/tools overflow-hidden rounded-xl bg-surface ring-1 ring-border">
        <div className="flex items-center gap-2 py-1.5 pr-2 pl-2">
          <h3 className="min-w-0 flex-1">
            <Collapsible.Trigger className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm font-semibold text-fg hover:bg-surface-hover">
              <ChevronRight
                aria-hidden
                size={16}
                className="shrink-0 text-fg-muted transition-transform group-data-[state=open]/tools:rotate-90"
              />
              <span className="truncate">{name}</span>
            </Collapsible.Trigger>
          </h3>
          <span className="shrink-0 text-xs text-fg-muted">
            {t("tools.count", { count, shown: visible.length === count ? count : `${visible.length} / ${count}` })}
          </span>
          <DropdownMenu
            align="end"
            label={t("tools.apply_group", { group: name })}
            trigger={
              <Button
                size="sm"
                variant="ghost"
                loading={applyAll.isPending}
                icon={<ListChecks size={16} aria-hidden />}
                aria-label={t("tools.apply_group_button", { group: name })}
                className="text-fg-muted"
              >
                <span className="hidden sm:inline">{t("tools.whole_group")}</span>
              </Button>
            }
            items={modes().map((mode) => ({
              label: t("tools.all_in", { mode: mode.label }),
              onSelect: () => applyAll.mutate(mode.value),
            }))}
          />
        </div>
        <Collapsible.Content className="collapsible-content">
          <ul className="divide-y divide-border border-t border-border">
            {visible.map((tool) => (
              <ToolRow key={tool.name} tool={tool} busy={applyAll.isPending} />
            ))}
          </ul>
        </Collapsible.Content>
      </section>
    </Collapsible.Root>
  );
}

/** Administration > Outils (step 32b): how each tool runs, for every user. */
export default function ToolsPage() {
  const { t } = useTranslation(["admin", "common"]);
  const tools = useQuery({ queryKey: TOOLS_KEY, queryFn: listTools });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const query = search.trim().toLocaleLowerCase(currentLanguage());
  const searching = query !== "" || filter !== "all";
  const groups = tools.data
    ? groupsOf(tools.data)
        .map(([name, members]) => ({
          name,
          members,
          visible: members.filter((tool) => matches(tool, query, filter)),
        }))
        .filter((group) => group.visible.length > 0)
    : [];
  return (
    <div className="space-y-10">
      <section className="space-y-4" aria-labelledby="tools-title">
        <div className="space-y-1">
          <h2 id="tools-title" className="text-xl font-semibold tracking-tight">
            {t("tools.title")}
          </h2>
          <p className="max-w-2xl text-sm text-fg-muted">
            {t("tools.intro")}
          </p>
        </div>
        {tools.data && tools.data.length > 0 && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative sm:max-w-xs sm:flex-1">
              <Search
                aria-hidden
                size={16}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted"
              />
              <input
                type="search"
                aria-label={t("tools.search")}
                placeholder={t("tools.search_placeholder")}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className={cn(fieldClass, "h-9 pl-9 text-sm")}
              />
            </div>
            <SegmentedControl label={t("tools.filter")} value={filter} options={filters()} onChange={setFilter} />
          </div>
        )}
        {tools.isPending && <p className="text-fg-muted">{t("common:loading")}</p>}
        {tools.isError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {tools.error.message}
          </p>
        )}
        {tools.data && groups.length === 0 && (
          <p className="rounded-xl bg-surface p-6 text-center text-sm text-fg-muted ring-1 ring-border">
            {searching ? t("tools.no_match") : t("tools.none")}
          </p>
        )}
        <div className="space-y-3">
          {groups.map((group) => (
            <ToolGroup
              key={group.name}
              name={group.name}
              tools={group.members}
              visible={group.visible}
              // A search always shows what it finds, even in a folded group.
              open={searching || !closed.has(group.name)}
              onOpenChange={(open) =>
                setClosed((previous) => {
                  const next = new Set(previous);
                  if (open) next.delete(group.name);
                  else next.add(group.name);
                  return next;
                })
              }
            />
          ))}
        </div>
      </section>
    </div>
  );
}
