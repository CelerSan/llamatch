import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Command } from "../api/commands.ts";
import { cn } from "../components/ui/cn.ts";

/** The commands offered while "/…" is typed, above the message field, which keeps the focus:
 * the arrows move the highlighted one (`current`). */
export default function CommandList({
  id,
  commands,
  current,
  onHighlight,
  onPick,
}: {
  id: string;
  commands: Command[];
  current: number;
  onHighlight: (index: number) => void;
  onPick: (command: Command) => void;
}) {
  const { t } = useTranslation("commands");
  const highlighted = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // In braces: recent browsers return a promise, that React would take for a clean-up.
    highlighted.current?.scrollIntoView?.({ block: "nearest" });
  }, [current]);
  return (
    <ul
      id={id}
      role="listbox"
      aria-label={t("title")}
      className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-64 overflow-y-auto rounded-xl border border-border bg-surface p-1.5 text-left shadow-pop"
    >
      {commands.map((command, index) => (
        <li
          key={command.id}
          id={`${id}-${index}`}
          ref={index === current ? highlighted : undefined}
          role="option"
          aria-selected={index === current}
          // The field keeps the focus (and a phone its keyboard).
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => index !== current && onHighlight(index)}
          onClick={() => onPick(command)}
          className={cn(
            "flex min-h-10 cursor-pointer items-baseline gap-3 rounded-lg px-3 py-2",
            index === current && "bg-surface-hover",
          )}
        >
          <span className="shrink-0 font-medium text-fg">/{command.name}</span>
          <span className="min-w-0 truncate text-sm text-fg-muted">
            {command.description || command.instructions}
          </span>
        </li>
      ))}
    </ul>
  );
}
