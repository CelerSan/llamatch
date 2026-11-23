import { useTranslation } from "react-i18next";
import { Box, Check, ChevronDown, Search, TriangleAlert } from "lucide-react";
import { Popover } from "radix-ui";
import { type KeyboardEvent, useId, useState } from "react";
import type { AvailableModel } from "../api/chat.ts";
import { cn } from "../components/ui/cn.ts";
import { popoverClass } from "../components/ui/popoverStyles.ts";
import { type ModelChoice, modelKey } from "./modelChoice.ts";
import { splitModelName } from "./messageStats.ts";

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Favourites first (their own group), then the other models by provider. */
function groupByProvider(models: AvailableModel[]) {
  const groups = new Map<string, AvailableModel[]>();
  const favorites = models.filter((m) => m.favorite);
  if (favorites.length) groups.set("Favoris", favorites);
  for (const model of models.filter((m) => !m.favorite)) {
    const group = groups.get(model.provider_name) ?? [];
    group.push(model);
    groups.set(model.provider_name, group);
  }
  return [...groups.entries()];
}

/**
 * Model selector of the message input: a button showing the current model, opening a panel
 * with a search field, the favourite models, then the others grouped by provider. Hidden models
 * are left out, unless the conversation uses one.
 * Keyboard: type to filter, ↑ ↓ to move, Enter to choose, Escape to close.
 */
export default function ModelPicker({
  choice,
  align = "start",
}: {
  choice: ModelChoice;
  /** Side of the trigger the list lines up with (« end » when the picker sits at the right). */
  align?: "start" | "end";
}) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const baseId = useId();

  if (choice.isLoading) {
    return <span className="px-2 text-sm text-fg-muted">{t("picker.loading")}</span>;
  }
  const current = choice.selected ? modelKey(choice.selected) : null;
  const offered = choice.models.filter((m) => !m.hidden || modelKey(m) === current);
  if (offered.length === 0) {
    return (
      <span className="px-2 text-sm text-danger">
        {choice.error ? t("picker.unavailable_all") : t("picker.none")}
      </span>
    );
  }

  const words = normalize(query).split(/\s+/).filter(Boolean);
  const filtered = offered.filter((m) => {
    const haystack = normalize(`${m.model_id} ${m.provider_name}`);
    return words.every((w) => haystack.includes(w));
  });
  const groups = groupByProvider(filtered);
  const flat = groups.flatMap(([, models]) => models);
  const optionId = (model: AvailableModel) => `${baseId}-${modelKey(model).replace(/\W/g, "_")}`;
  const activeModel = flat[Math.min(active, flat.length - 1)];

  function pick(model: AvailableModel) {
    choice.choose(modelKey(model));
    setOpen(false);
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setQuery("");
      setActive(Math.max(0, flat.findIndex((m) => modelKey(m) === current)));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!flat.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (Math.min(i, flat.length - 1) + step + flat.length) % flat.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeModel) pick(activeModel);
    }
  }

  const name = choice.selected ? splitModelName(choice.selected.model_id) : null;
  const triggerLabel = choice.selected
    ? t("picker.current", { model: choice.selected.model_id, provider: choice.selected.provider_name })
    : choice.unavailable
      ? t("picker.unavailable", { model: choice.unavailable })
      : t("picker.choose");

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          title={triggerLabel}
          className={cn(
            "inline-flex h-8 max-w-[45vw] min-w-0 items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors hover:bg-surface-hover sm:max-w-72",
            choice.selected ? "text-fg-muted hover:text-fg" : "text-danger",
          )}
        >
          {choice.selected ? (
            <Box size={14} aria-hidden className="shrink-0" />
          ) : (
            <TriangleAlert size={14} aria-hidden className="shrink-0" />
          )}
          <span className="truncate">{name ? name.name : (choice.unavailable ?? t("picker.choose"))}</span>
          {name?.size && (
            <span className="shrink-0 rounded border border-border-strong px-1 text-[0.6875rem] leading-4">
              {name.size}
            </span>
          )}
          <ChevronDown size={14} aria-hidden className="shrink-0" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align={align}
          sideOffset={8}
          collisionPadding={12}
          aria-label={t("picker.dialog")}
          className={cn(popoverClass, "w-80 max-w-[calc(100vw-2rem)] p-1.5")}
        >
          <div className="flex items-center gap-2 border-b border-border px-2 pb-1.5">
            <Search size={14} aria-hidden className="text-fg-muted" />
            <input
              role="combobox"
              aria-label={t("picker.search")}
              aria-expanded
              aria-controls={`${baseId}-list`}
              aria-activedescendant={activeModel ? optionId(activeModel) : undefined}
              autoComplete="off"
              placeholder={t("picker.search_placeholder")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className="h-8 w-full bg-transparent text-sm text-fg outline-none placeholder:text-fg-muted focus-visible:outline-none"
            />
          </div>
          <div id={`${baseId}-list`} role="listbox" aria-label={t("picker.list")} className="max-h-72 overflow-y-auto pt-1">
            {flat.length === 0 && (
              <p className="px-2.5 py-2 text-sm text-fg-muted">{t("picker.no_match")}</p>
            )}
            {groups.map(([provider, models], groupIndex) => (
              <div key={provider} role="group" aria-labelledby={`${baseId}-group-${groupIndex}`}>
                <div
                  id={`${baseId}-group-${groupIndex}`}
                  className="px-2.5 pt-2 pb-1 text-xs font-medium text-fg-muted"
                >
                  {provider}
                </div>
                {models.map((model) => {
                  const key = modelKey(model);
                  const isActive = activeModel === model;
                  return (
                    <div
                      key={key}
                      id={optionId(model)}
                      role="option"
                      aria-selected={key === current}
                      data-active={isActive || undefined}
                      onMouseMove={() => setActive(flat.indexOf(model))}
                      onClick={() => pick(model)}
                      className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-fg select-none data-[active]:bg-surface-hover"
                    >
                      <span className="min-w-0 flex-1 truncate">{model.model_id}</span>
                      {provider === "Favoris" && (
                        <span className="shrink-0 text-xs text-fg-muted">{model.provider_name}</span>
                      )}
                      {key === current && <Check size={14} aria-hidden className="text-accent" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
