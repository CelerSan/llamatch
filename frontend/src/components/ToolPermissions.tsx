import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  listUsableTools,
  type ToolInfo,
  type ToolMode,
  type ToolRules,
  USABLE_TOOLS_KEY,
} from "../api/tools.ts";
import { cn } from "./ui/cn.ts";
import { fieldClass } from "./ui/fieldStyles.ts";
import Select from "./ui/Select.tsx";

const MODES: ToolMode[] = ["confirm", "auto", "forbidden"];
const INHERITED = "inherited";

function byGroup(tools: ToolInfo[]) {
  const groups = new Map<string, ToolInfo[]>();
  for (const tool of tools) groups.set(tool.group, [...(groups.get(tool.group) ?? []), tool]);
  return [...groups.entries()];
}

/**
 * The tools a workspace or a persona allows (step 60): all of them, or only the checked ones;
 * and how each runs: as decided above it (`inherited` names that choice), or in its own mode.
 * Tools forbidden by an administrator are not listed.
 */
export default function ToolPermissions({
  rules,
  inherited,
  disabled = false,
  collapsed = false,
  onAllowed,
  onMode,
}: {
  rules: ToolRules;
  inherited: (tool: ToolInfo) => string;
  disabled?: boolean;
  /** The list is folded while every tool is allowed. */
  collapsed?: boolean;
  onAllowed: (names: string[] | null) => void;
  /** null: as decided above. */
  onMode: (name: string, mode: ToolMode | null) => void;
}) {
  const { t } = useTranslation(["tools", "admin", "chat", "common"]);
  const tools = useQuery({ queryKey: USABLE_TOOLS_KEY, queryFn: listUsableTools });
  const only = rules.allowed_tools !== null;
  const allowed = new Set(rules.allowed_tools ?? []);

  function check(names: string[], on: boolean) {
    const next = new Set(allowed);
    for (const name of names) {
      if (on) next.add(name);
      else next.delete(name);
    }
    onAllowed([...next].sort());
  }

  const list = (
    <div className="space-y-4">
      {byGroup(tools.data ?? []).map(([group, members]) => {
        const names = members.map((tool) => tool.name);
        const all = names.every((name) => allowed.has(name));
        const action = all ? t("chat:tools.uncheck_all") : t("chat:tools.check_all");
        return (
          <section key={group} aria-label={group}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-fg-muted">{group}</h3>
              {only && (
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t("chat:tools.group_action", { action, group })}
                  className="shrink-0 rounded-md px-2 py-0.5 text-xs text-accent hover:bg-surface-hover"
                  onClick={() => check(names, !all)}
                >
                  {action}
                </button>
              )}
            </div>
            <ul className="divide-y divide-border">
              {members.map((tool) => {
                const offered = !only || allowed.has(tool.name);
                return (
                  <li
                    key={tool.name}
                    className="flex min-h-13 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2"
                  >
                    {only ? (
                      <label className="flex min-w-0 cursor-pointer items-center gap-2.5 text-sm text-fg">
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 accent-accent"
                          checked={offered}
                          disabled={disabled}
                          onChange={(event) => check([tool.name], event.target.checked)}
                        />
                        <span className="min-w-0 truncate" title={tool.description}>
                          {tool.label}
                        </span>
                      </label>
                    ) : (
                      <span className="min-w-0 truncate text-sm text-fg" title={tool.description}>
                        {tool.label}
                      </span>
                    )}
                    {offered && (
                      <div className="w-64 max-w-full">
                        <select
                          aria-label={t("mode_of", { tool: tool.label })}
                          value={rules.tool_modes[tool.name] ?? INHERITED}
                          disabled={disabled}
                          onChange={(event) => {
                            const mode = event.target.value;
                            onMode(tool.name, mode === INHERITED ? null : (mode as ToolMode));
                          }}
                          className={cn(fieldClass, "h-9 text-sm")}
                        >
                          <option value={INHERITED}>{inherited(tool)}</option>
                          {MODES.map((mode) => (
                            <option key={mode} value={mode}>
                              {t(`admin:tools.modes.${mode}`)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-4">
      <Select
        label={t("allowed")}
        hint={only ? (allowed.size ? t("only_hint") : t("only_none")) : undefined}
        value={only ? "only" : "all"}
        disabled={disabled}
        onChange={(event) => onAllowed(event.target.value === "only" ? [] : null)}
      >
        <option value="all">{t("all")}</option>
        <option value="only">{t("only")}</option>
      </Select>
      {tools.isPending && <p className="text-sm text-fg-muted">{t("common:loading")}</p>}
      {tools.isError && <p className="text-sm text-danger">{tools.error.message}</p>}
      {tools.data?.length === 0 && <p className="text-sm text-fg-muted">{t("none")}</p>}
      {collapsed ? (
        <details open={only}>
          <summary className="cursor-pointer text-sm text-fg-muted">{t("details")}</summary>
          <div className="pt-3">{list}</div>
        </details>
      ) : (
        list
      )}
    </div>
  );
}
