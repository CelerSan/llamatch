import { useTranslation } from "react-i18next";
import { Calculator, Globe, Plug, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { useId } from "react";

export interface ChecklistTool {
  name: string;
  description: string;
  category?: string;
  /** Heading of its group ("Navigateur", "MCP · serveur"…). */
  group?: string;
  /** Short name shown first (the full name, seen by the model, is shown below it). */
  label?: string;
}

type ToolChecklistProps = {
  legend: string;
  hint: string;
  tools: ChecklistTool[];
  /** Tools taken away (unchecked). */
  excluded: Set<string>;
  /** Tools that cannot be checked here, with the reason shown next to them. */
  locked?: Map<string, string>;
  onChange: (excluded: Set<string>) => void;
};

const ICONS: Record<string, ReactNode> = {
  browser: <Globe size={16} aria-hidden />,
  demo: <Calculator size={16} aria-hidden />,
  mcp: <Plug size={16} aria-hidden />,
};

function groupsOf(tools: ChecklistTool[]) {
  const groups = new Map<string, ChecklistTool[]>();
  for (const tool of tools) {
    const key = tool.group ?? "Outils";
    groups.set(key, [...(groups.get(key) ?? []), tool]);
  }
  return [...groups.entries()];
}

/**
 * The tools attributed to a model, one card per group (browser, demo, each MCP server, custom
 * tools): checked ones are offered to it.
 */
export default function ToolChecklist({
  legend,
  hint,
  tools,
  excluded,
  locked = new Map(),
  onChange,
}: ToolChecklistProps) {
  const { t } = useTranslation("chat");
  const id = useId();
  function set(names: string[], on: boolean) {
    const next = new Set(excluded);
    for (const name of names) {
      if (on) next.delete(name);
      else next.add(name);
    }
    onChange(next);
  }
  return (
    <fieldset className="space-y-3" aria-describedby={`${id}-hint`}>
      <legend className="text-sm font-medium">{legend}</legend>
      <p id={`${id}-hint`} className="text-sm text-fg-muted">
        {hint}
      </p>
      {tools.length === 0 && <p className="text-sm text-fg-muted">{t("tools.none")}</p>}
      {groupsOf(tools).map(([group, members]) => {
        const free = members.filter((t) => !locked.has(t.name)).map((t) => t.name);
        const checked = free.filter((name) => !excluded.has(name)).length;
        const all = checked === free.length;
        return (
          <section
            key={group}
            aria-label={group}
            className="overflow-hidden rounded-lg ring-1 ring-border"
          >
            <header className="flex items-center justify-between gap-2 bg-surface-muted px-3 py-2">
              <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-fg">
                {ICONS[members[0]?.category ?? ""] ?? <Wrench size={16} aria-hidden />}
                <span className="truncate">{group}</span>
                <span className="text-xs font-normal text-fg-muted">
                  {checked}/{free.length}
                </span>
              </span>
              {free.length > 0 && (
                <button
                  type="button"
                  aria-label={t("tools.group_action", { action: all ? t("tools.uncheck_all") : t("tools.check_all"), group })}
                  className="shrink-0 rounded-md px-2 py-0.5 text-xs text-accent hover:bg-surface-hover"
                  onClick={() => set(free, !all)}
                >
                  {all ? t("tools.uncheck_all") : t("tools.check_all")}
                </button>
              )}
            </header>
            <ul className="divide-y divide-border">
              {members.map((tool) => {
                const reason = locked.get(tool.name);
                const label = tool.label ?? tool.name;
                return (
                  <li key={tool.name}>
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-surface-hover has-disabled:cursor-not-allowed has-disabled:opacity-60">
                      <input
                        type="checkbox"
                        className="mt-1 size-4 shrink-0 accent-accent"
                        checked={!reason && !excluded.has(tool.name)}
                        disabled={!!reason}
                        onChange={(event) => set([tool.name], event.target.checked)}
                      />
                      <span className="min-w-0">
                        <span className="font-medium text-fg">{label}</span>
                        {reason && <span className="text-fg-muted"> ({reason})</span>}
                        {label !== tool.name && (
                          <span className="ml-2 font-mono text-xs text-fg-muted">{tool.name}</span>
                        )}
                        {tool.description && (
                          <span className="block text-xs text-fg-muted">{tool.description}</span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </fieldset>
  );
}
