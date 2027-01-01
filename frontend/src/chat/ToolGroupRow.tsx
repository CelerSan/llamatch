import { Calculator, ChevronRight, Files, Globe, Plug, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../components/ui/cn.ts";
import Switch from "../components/ui/Switch.tsx";
import type { ToolGroup } from "./useModelTools.ts";

const ICONS: Record<string, ReactNode> = {
  browser: <Globe size={16} aria-hidden />,
  demo: <Calculator size={16} aria-hidden />,
  mcp: <Plug size={16} aria-hidden />,
  documents: <Files size={16} aria-hidden />,
};

/** A group of tools in the menu « + »: a switch for all of them, and the list when unfolded. */
export default function ToolGroupRow({
  group,
  excluded,
  muted,
  disabled,
  onChange,
}: {
  group: ToolGroup;
  excluded: Set<string>;
  /** MCP tools while « Outils MCP » is off: kept, but not offered in this conversation. */
  muted: boolean;
  disabled: boolean;
  onChange: (names: string[], on: boolean) => void;
}) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);
  const names = group.tools.map((tool) => tool.name);
  const checked = names.filter((n) => !excluded.has(n)).length;
  const listId = `tools-${group.name.replace(/\W+/g, "-")}`;
  return (
    <li className={cn("rounded-md", open && "bg-surface-muted")}>
      <div className="flex items-center gap-2 pr-2.5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t("tools.group_detail", { group: group.name })}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-surface-hover max-md:min-h-11",
            muted ? "text-fg-muted" : "text-fg",
          )}
        >
          <span className="shrink-0 text-fg-muted">
            {ICONS[group.category] ?? <Wrench size={16} aria-hidden />}
          </span>
          <span className="min-w-0 truncate">{group.name}</span>
          <span className="shrink-0 text-xs text-fg-muted tabular-nums">
            {checked}/{names.length}
          </span>
          <ChevronRight
            size={14}
            aria-hidden
            className={cn("shrink-0 text-fg-muted transition-transform", open && "rotate-90")}
          />
        </button>
        <Switch
          label={<span className="sr-only">{t("tools.group_switch", { group: group.name })}</span>}
          checked={checked > 0}
          disabled={disabled}
          onCheckedChange={(on) => onChange(names, on)}
          className="relative shrink-0 gap-0"
        />
      </div>
      {open && (
        <ul id={listId} className="space-y-0.5 px-1 pb-1">
          {group.tools.map((tool) => (
            <li key={tool.name}>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-surface-hover has-disabled:cursor-not-allowed has-disabled:opacity-60 max-md:min-h-11">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-accent"
                  checked={!excluded.has(tool.name)}
                  disabled={disabled}
                  onChange={(event) => onChange([tool.name], event.target.checked)}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-fg">{tool.label ?? tool.name}</span>
                  {tool.description && (
                    <span className="block line-clamp-1 text-xs text-fg-muted" title={tool.description}>
                      {tool.description}
                    </span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
