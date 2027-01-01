import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Search, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { Popover } from "radix-ui";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import type { AvailableModel } from "../api/chat.ts";
import type { Persona } from "../api/personas.ts";
import Avatar from "../components/ui/Avatar.tsx";
import { cn } from "../components/ui/cn.ts";
import { popoverClass } from "../components/ui/popoverStyles.ts";
import { type ModelChoice, modelKey } from "./modelChoice.ts";
import { splitModelName } from "./messageStats.ts";
import ModelSettingsDialog from "./ModelSettingsDialog.tsx";
import { useModelSettings } from "./useModelSettings.ts";

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

const isPersona = (item: Persona | AvailableModel): item is Persona => "id" in item;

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
 * Model menu, at the top left of a conversation: a button showing the current model, opening a
 * panel with a search field, the personas (step 42), the favourite models, then the others
 * grouped by provider, and « Personnaliser » (the user's own settings for the current one).
 * Hidden models are left out, unless the conversation uses one.
 * Keyboard: type to filter, ↑ ↓ to move, Enter to choose, Escape to close.
 */
export default function ModelPicker({ choice }: { choice: ModelChoice }) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const baseId = useId();
  const [customizing, setCustomizing] = useState(false);
  // Opened once the menu is closed, so that the focus comes back to its button afterwards.
  const customizeNext = useRef(false);
  const mine = useModelSettings(choice.selected).data?.mine;
  const customized = mine?.temperature != null || !!mine?.system_prompt;

  if (choice.isLoading) {
    return <span className="px-2 text-sm text-fg-muted">{t("picker.loading")}</span>;
  }
  const current = choice.selected && !choice.persona ? modelKey(choice.selected) : null;
  const offered = choice.models.filter((m) => !m.hidden || modelKey(m) === current);
  const personas = choice.personas.filter((p) => p.available || p.id === choice.persona?.id);
  if (offered.length + personas.length === 0) {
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
  const shownPersonas = personas.filter((p) => {
    const haystack = normalize(`${p.name} ${p.model}`);
    return words.every((w) => haystack.includes(w));
  });
  const flat: (Persona | AvailableModel)[] = [
    ...shownPersonas,
    ...groups.flatMap(([, models]) => models),
  ];
  const optionId = (item: Persona | AvailableModel) =>
    `${baseId}-${(isPersona(item) ? `persona-${item.id}` : modelKey(item)).replace(/\W/g, "_")}`;
  const isCurrent = (item: Persona | AvailableModel) =>
    isPersona(item) ? item.id === choice.persona?.id : modelKey(item) === current;
  const activeModel = flat[Math.min(active, flat.length - 1)];

  function pick(item: Persona | AvailableModel) {
    if (isPersona(item)) choice.choosePersona(item);
    else choice.choose(modelKey(item));
    setOpen(false);
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setQuery("");
      setActive(Math.max(0, flat.findIndex(isCurrent)));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!flat.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (Math.min(active, flat.length - 1) + step + flat.length) % flat.length;
      setActive(next);
      document.getElementById(optionId(flat[next]))?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeModel) pick(activeModel);
    }
  }

  const name = choice.selected ? splitModelName(choice.selected.model_id) : null;
  const triggerLabel = choice.persona && choice.selected
    ? t("picker.current_persona", { name: choice.persona.name, model: choice.selected.model_id })
    : choice.selected
    ? t("picker.current", { model: choice.selected.model_id, provider: choice.selected.provider_name })
    : choice.unavailable
      ? t("picker.unavailable", { model: choice.unavailable })
      : t("picker.choose");

  return (
    <>
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          title={triggerLabel}
          className={cn(
            "inline-flex h-10 min-w-0 items-center gap-1.5 rounded-md px-2.5 text-base font-semibold transition-colors hover:bg-surface-hover data-[state=open]:bg-surface-hover max-md:h-11 md:max-w-72",
            choice.selected ? "text-fg" : "text-danger",
          )}
        >
          {choice.persona && choice.selected ? (
            <Avatar name={choice.persona.name} src={choice.persona.avatar_url ?? undefined} size={22} />
          ) : (
            !choice.selected && <TriangleAlert size={16} aria-hidden className="shrink-0" />
          )}
          <span className="truncate">{choice.persona?.name ?? (name ? name.name : (choice.unavailable ?? t("picker.choose")))}</span>
          {!choice.persona && name?.size && (
            <span className="shrink-0 rounded border border-border-strong px-1 text-xs leading-4 font-normal text-fg-muted max-sm:hidden">
              {name.size}
            </span>
          )}
          <ChevronDown size={16} aria-hidden className="shrink-0 text-fg-muted" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label={t("picker.dialog")}
          onCloseAutoFocus={() => {
            if (!customizeNext.current) return;
            customizeNext.current = false;
            setTimeout(() => setCustomizing(true), 0);
          }}
          className={cn(popoverClass, "flex max-h-[min(30rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] flex-col p-1.5")}
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-2 pb-1.5">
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
              className="h-8 w-full bg-transparent max-md:h-10 text-sm text-fg outline-none placeholder:text-fg-muted focus-visible:outline-none"
            />
          </div>
          <div id={`${baseId}-list`} role="listbox" aria-label={t("picker.list")} className="relative min-h-0 flex-1 overflow-y-auto pt-1">
            {flat.length === 0 && (
              <p className="px-2.5 py-2 text-sm text-fg-muted">{t("picker.no_match")}</p>
            )}
            {shownPersonas.length > 0 && (
              <div role="group" aria-labelledby={`${baseId}-personas`}>
                <div
                  id={`${baseId}-personas`}
                  className="px-2.5 pt-2 pb-1 text-xs font-medium text-fg-muted"
                >
                  {t("picker.personas")}
                </div>
                {shownPersonas.map((persona) => (
                  <div
                    key={persona.id}
                    id={optionId(persona)}
                    role="option"
                    aria-label={persona.name}
                    aria-selected={isCurrent(persona)}
                    data-active={activeModel === persona || undefined}
                    onMouseMove={() => setActive(flat.indexOf(persona))}
                    onClick={() => pick(persona)}
                    className="flex min-h-10 cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 max-md:min-h-11 text-sm text-fg select-none data-[active]:bg-surface-hover"
                  >
                    <Avatar name={persona.name} src={persona.avatar_url ?? undefined} size={22} />
                    <span className="min-w-0 flex-1 truncate">{persona.name}</span>
                    <span className="max-w-28 shrink-0 truncate text-xs text-fg-muted">
                      {persona.model}
                    </span>
                    {isCurrent(persona) && <Check size={14} aria-hidden className="text-accent" />}
                  </div>
                ))}
              </div>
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
                      className="flex min-h-10 cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 max-md:min-h-11 text-sm text-fg select-none data-[active]:bg-surface-hover"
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
          {choice.selected && (
            <div className="mt-1.5 shrink-0 border-t border-border pt-1.5">
              <button
                type="button"
                onClick={() => {
                  customizeNext.current = true;
                  setOpen(false);
                }}
                className="flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-fg hover:bg-surface-hover max-md:min-h-11"
              >
                <SlidersHorizontal size={16} aria-hidden className="shrink-0 text-fg-muted" />
                <span className="min-w-0 truncate">
                  {t("settings.open", { model: choice.selected.model_id })}
                </span>
                {customized && (
                  <>
                    <span aria-hidden className="ml-auto size-2 shrink-0 rounded-full bg-accent" />
                    <span className="sr-only">{t("settings.customized")}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    {customizing && choice.selected && (
      <ModelSettingsDialog model={choice.selected} onClose={() => setCustomizing(false)} />
    )}
    </>
  );
}
