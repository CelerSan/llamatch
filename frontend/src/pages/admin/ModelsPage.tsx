import i18n from "../../i18n/index.ts";
import { formatNumber } from "../../i18n/format.ts";

import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Search, Star, TriangleAlert, X } from "lucide-react";
import { useSearchParams } from "react-router";
import { setDefaultModelSetting } from "../../api/admin.ts";
import type { AvailableModel } from "../../api/chat.ts";
import { getLibrary, LIBRARY_KEY, type LibraryModel, setFavorite, setTitleModel } from "../../api/library.ts";
import {
  type DefaultSettings,
  listModelDefaults,
  type ModelDefaults,
  parseNumber,
  saveModelDefaults,
} from "../../api/modelSettings.ts";
import { setModelVisibility, type Visibility } from "../../api/providers.ts";
import { modelKey } from "../../chat/modelChoice.ts";
import { cn } from "../../components/ui/cn.ts";
import IconButton from "../../components/ui/IconButton.tsx";
import VideoCostPanel from "./VideoCostPanel.tsx";
import { listTools, TOOLS_KEY } from "../../api/tools.ts";
import ToolChecklist from "../../chat/ToolChecklist.tsx";
import Badge from "../../components/ui/Badge.tsx";
import Button from "../../components/ui/Button.tsx";
import ConfirmDialog, { type Question } from "../../components/ui/ConfirmDialog.tsx";
import Select from "../../components/ui/Select.tsx";
import Switch from "../../components/ui/Switch.tsx";
import TextArea from "../../components/ui/TextArea.tsx";
import TextField from "../../components/ui/TextField.tsx";
import { useToast } from "../../components/ui/toastContext.ts";

const DEFAULTS_KEY = ["admin", "model-settings"] as const;

type NumberField = "temperature" | "top_p" | "max_context" | "max_tokens" | "thinking_budget";

const NUMBER_FIELDS: {
  field: NumberField;
  label: string;
  hint: string;
  check: (v: number) => string | null;
}[] = [
  {
    field: "temperature",
    get label() {
      return i18n.t("admin:models.fields.temperature");
    },
    get hint() {
      return i18n.t("admin:models.fields.temperature_hint");
    },
    check: (v) => (v >= 0 && v <= 2 ? null : i18n.t("admin:models.fields.temperature_error")),
  },
  {
    field: "top_p",
    get label() {
      return i18n.t("admin:models.fields.top_p");
    },
    get hint() {
      return i18n.t("admin:models.fields.top_p_hint");
    },
    check: (v) => (v > 0 && v <= 1 ? null : i18n.t("admin:models.fields.top_p_error")),
  },
  {
    field: "max_context",
    get label() {
      return i18n.t("admin:models.fields.max_context");
    },
    get hint() {
      return i18n.t("admin:models.fields.max_context_hint");
    },
    check: (v) => (Number.isInteger(v) && v >= 256 ? null : i18n.t("admin:models.fields.max_context_error")),
  },
  {
    field: "max_tokens",
    get label() {
      return i18n.t("admin:models.fields.max_tokens");
    },
    get hint() {
      return i18n.t("admin:models.fields.max_tokens_hint");
    },
    check: (v) => (Number.isInteger(v) && v >= 1 ? null : i18n.t("admin:models.fields.max_tokens_error")),
  },
  {
    field: "thinking_budget",
    get label() {
      return i18n.t("admin:models.fields.thinking_budget");
    },
    get hint() {
      return i18n.t("admin:models.fields.thinking_budget_hint");
    },
    check: (v) => (Number.isInteger(v) && v >= 1024 && v <= 1_000_000 ? null : i18n.t("admin:models.fields.thinking_budget_error")),
  },
];

type Capability = "vision" | "video" | "audio";
type Choice = "auto" | "yes" | "no";

// Names: admin:models.capabilities.<capability>.
const CAPABILITIES: Capability[] = ["vision", "video", "audio"];

function toChoice(value: boolean | null): Choice {
  return value === null ? "auto" : value ? "yes" : "no";
}

function fromChoice(choice: Choice): boolean | null {
  return choice === "auto" ? null : choice === "yes";
}

function detectedLabel(value: boolean | null) {
  return i18n.t(value === null ? "admin:models.detected.none" : value ? "admin:models.detected.yes" : "admin:models.detected.no");
}

function formatTokens(tokens: number) {
  return i18n.t("common:units.tokens", { count: tokens, formatted: formatNumber(tokens) });
}

const EMPTY: DefaultSettings = {
  temperature: null,
  top_p: null,
  max_context: null,
  max_tokens: null,
  thinking_budget: null,
  system_prompt: null,
  include_reasoning: null,
  tools_enabled: null,
  excluded_tools: null,
  supports_vision: null,
  supports_video: null,
  supports_audio: null,
  transcription: null,
  media_history: null,
};

// Names: admin:models.media_history.<value or "default"> and admin:models.transcription.<…>.
const MEDIA_HISTORY_CHOICES = ["", "last", "all"];
const TRANSCRIPTION_CHOICES = ["", "local", "api", "off"];

function ModelForm({
  model,
  saved,
  providerType,
}: {
  model: AvailableModel;
  saved: DefaultSettings;
  providerType: string;
}) {
  const { t } = useTranslation(["admin", "common"]);
  // Tools (step 32a): OpenAI format only; Anthropic and Google come later (step 60).
  const toolsPossible = providerType === "openai_compatible";
  const queryClient = useQueryClient();
  const notify = useToast();
  const [texts, setTexts] = useState<Record<NumberField, string>>({
    temperature: saved.temperature?.toString() ?? "",
    top_p: saved.top_p?.toString() ?? "",
    max_context: saved.max_context?.toString() ?? "",
    max_tokens: saved.max_tokens?.toString() ?? "",
    thinking_budget: saved.thinking_budget?.toString() ?? "",
  });
  const [prompt, setPrompt] = useState(saved.system_prompt ?? "");
  const [includeReasoning, setIncludeReasoning] = useState(!!saved.include_reasoning);
  const [toolsEnabled, setToolsEnabled] = useState(!!saved.tools_enabled);
  const [excludedTools, setExcludedTools] = useState(() => new Set(saved.excluded_tools ?? []));
  const tools = useQuery({
    queryKey: TOOLS_KEY,
    queryFn: listTools,
    enabled: toolsPossible && toolsEnabled,
  });
  const [capabilities, setCapabilities] = useState<Record<Capability, Choice>>({
    vision: toChoice(saved.supports_vision),
    video: toChoice(saved.supports_video),
    audio: toChoice(saved.supports_audio),
  });
  const [transcription, setTranscription] = useState(saved.transcription ?? "");
  const [mediaHistory, setMediaHistory] = useState(saved.media_history ?? "");
  const values = Object.fromEntries(
    NUMBER_FIELDS.map(({ field }) => [field, parseNumber(texts[field])]),
  ) as Record<NumberField, number | null>;
  const errors = Object.fromEntries(
    NUMBER_FIELDS.map(({ field, check }) => {
      const v = values[field];
      return [field, v === null ? null : Number.isNaN(v) ? t("models.invalid_number") : check(v)];
    }),
  ) as Record<NumberField, string | null>;
  const save = useMutation({
    mutationFn: (value: ModelDefaults) => saveModelDefaults(value),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DEFAULTS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["model-settings"] });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["models"] });
      notify({ title: t("models.saved", { model: model.model_id }), tone: "success" });
    },
  });
  const [question, setQuestion] = useState<Question | null>(null);
  const base = { provider_id: model.provider_id, model_id: model.model_id };

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (Object.values(errors).some(Boolean)) return;
    save.mutate({
      ...base,
      ...values,
      system_prompt: prompt.trim() || null,
      include_reasoning: includeReasoning || null,
      tools_enabled: (toolsPossible && toolsEnabled) || null,
      excluded_tools: excludedTools.size ? [...excludedTools].sort() : null,
      supports_vision: fromChoice(capabilities.vision),
      supports_video: fromChoice(capabilities.video),
      supports_audio: fromChoice(capabilities.audio),
      transcription: (transcription || null) as DefaultSettings["transcription"],
      media_history: (mediaHistory || null) as DefaultSettings["media_history"],
    });
  }

  function reset() {
    setTexts({ temperature: "", top_p: "", max_context: "", max_tokens: "", thinking_budget: "" });
    setPrompt("");
    setIncludeReasoning(false);
    setToolsEnabled(false);
    setExcludedTools(new Set());
    setCapabilities({ vision: "auto", video: "auto", audio: "auto" });
    setTranscription("");
    setMediaHistory("");
    save.mutate({ ...base, ...EMPTY });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 pt-2 text-fg">
      <div className="grid gap-4 sm:grid-cols-2">
        {NUMBER_FIELDS.map(({ field, label, hint }) => (
          <TextField
            key={field}
            label={label}
            inputMode="decimal"
            placeholder={
              field === "max_context" && model.detected.context_length
                ? t("models.announced", { tokens: formatTokens(model.detected.context_length) })
                : t("models.server_default")
            }
            hint={hint}
            error={errors[field]}
            value={texts[field]}
            onChange={(event) => setTexts((previous) => ({ ...previous, [field]: event.target.value }))}
          />
        ))}
      </div>
      <TextArea
        label={t("models.system_prompt")}
        rows={4}
        placeholder={t("models.system_prompt_none")}
        hint={t("models.system_prompt_hint")}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("models.reads")}</legend>
        <p className="text-sm text-fg-muted">
          {t("models.reads_hint")}
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          {CAPABILITIES.map((key) => (
            <Select
              key={key}
              label={t(`models.capabilities.${key}`)}
              value={capabilities[key]}
              onChange={(event) =>
                setCapabilities((c) => ({ ...c, [key]: event.target.value as Choice }))
              }
            >
              <option value="auto">{t("models.automatic", { detected: detectedLabel(model.detected[key]) })}</option>
              <option value="yes">{t("models.yes")}</option>
              <option value="no">{t("models.no")}</option>
            </Select>
          ))}
        </div>
      </fieldset>
      {model.supports_video && <VideoCostPanel model={model} />}
      <Select
        label={t("models.transcription_label")}
        hint={t("models.transcription_hint")}
        value={transcription}
        onChange={(event) => setTranscription(event.target.value)}
      >
        {TRANSCRIPTION_CHOICES.map((choice) => (
          <option key={choice} value={choice}>
            {t(`models.transcription.${choice || "default"}`)}
          </option>
        ))}
      </Select>
      <Select
        label={t("models.media_label")}
        hint={t("models.media_hint")}
        value={mediaHistory}
        onChange={(event) => setMediaHistory(event.target.value)}
      >
        {MEDIA_HISTORY_CHOICES.map((choice) => (
          <option key={choice} value={choice}>
            {t(`models.media_history.${choice || "default"}`)}
          </option>
        ))}
      </Select>
      <div className="space-y-1">
        <Switch
          label={t("models.include_reasoning")}
          checked={includeReasoning}
          onCheckedChange={setIncludeReasoning}
        />
        <p className="text-sm text-fg-muted">
          {t("models.include_reasoning_hint")}
        </p>
      </div>
      <div className="space-y-1">
        <Switch
          label={t("models.tools")}
          checked={toolsPossible && toolsEnabled}
          disabled={!toolsPossible}
          onCheckedChange={setToolsEnabled}
        />
        <p className="text-sm text-fg-muted">
          {toolsPossible
            ? t("models.tools_possible")
            : t("models.tools_impossible")}
        </p>
        {toolsPossible && toolsEnabled && tools.data && (
          <ToolChecklist
            legend={t("models.tools_default")}
            hint={t("models.tools_default_hint")}
            tools={tools.data}
            excluded={excludedTools}
            locked={
              new Map(
                tools.data
                  .filter((tool) => tool.mode === "forbidden")
                  .map((tool) => [tool.name, t("models.tool_forbidden")]),
              )
            }
            onChange={setExcludedTools}
          />
        )}
      </div>
      {save.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {save.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          disabled={save.isPending}
          onClick={() =>
            setQuestion({
              title: t("models.reset_title", { model: model.model_id }),
              text: t("models.reset_text"),
              yes: t("models.reset_yes"),
              danger: true,
              action: reset,
            })
          }
        >
          {t("models.reset")}
        </Button>
        <Button type="submit" loading={save.isPending}>
          {t("common:actions.save")}
        </Button>
      </div>
      <ConfirmDialog question={question} onClose={() => setQuestion(null)} />
    </form>
  );
}

function settingsCount(saved: DefaultSettings | undefined) {
  if (!saved) return 0;
  const fields = [
    ...NUMBER_FIELDS.map((f) => f.field),
    "system_prompt",
    "include_reasoning",
    "tools_enabled",
    "excluded_tools",
    "supports_vision",
    "supports_video",
    "supports_audio",
    "transcription",
    "media_history",
  ] as const;
  return fields.filter((field) => saved[field] !== null && saved[field] !== "").length;
}

function formatContext(tokens: number | null) {
  if (!tokens) return "—";
  if (tokens >= 1_000_000) return `${formatNumber(Math.round(tokens / 104_857.6) / 10)} M`;
  return `${Math.round(tokens / 1024)} k`;
}

// Names: admin:models.filters.<vision|video|audio>, admin:models.visibility.<visibility>.
const CAPABILITY_FILTERS = [
  { key: "supports_vision", name: "vision" },
  { key: "supports_video", name: "video" },
  { key: "supports_audio", name: "audio" },
] as const;

const VISIBILITIES: Visibility[] = ["all", "admins", "hidden"];

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Administration > Modèles: the model library. On the left, every model of every provider
 * (search, filters, favourite star, roles); on the right, the selected model: where it is
 * offered, its roles, and its default settings for everyone. */
export default function ModelsPage() {
  const { t } = useTranslation(["admin", "common"]);
  const [params, setParams] = useSearchParams();
  const wanted = params.get("model");
  const library = useQuery({ queryKey: LIBRARY_KEY, queryFn: getLibrary });
  const defaults = useQuery({ queryKey: DEFAULTS_KEY, queryFn: listModelDefaults });
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("all");
  const [caps, setCaps] = useState<Set<string>>(new Set());
  const [onlyShown, setOnlyShown] = useState(false);
  const savedByKey = new Map((defaults.data ?? []).map((d) => [modelKey(d), d]));

  if (library.isPending || defaults.isPending) return <p className="text-fg-muted">{t("common:loading")}</p>;
  if (library.isError || defaults.isError) {
    return (
      <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
        {(library.error ?? defaults.error)?.message}
      </p>
    );
  }
  const providers = library.data;
  if (!providers.length) {
    return <p className="text-fg-muted">{t("models.none")}</p>;
  }
  const all = providers.flatMap((p) => p.models);
  const selected = all.find((m) => modelKey(m) === wanted) ?? null;
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const groups = providers
    .filter((p) => provider === "all" || String(p.id) === provider)
    .map((p) => ({
      ...p,
      rows: p.models
        .filter((m) => words.every((w) => normalize(`${m.model_id} ${p.name}`).includes(w)))
        .filter((m) => [...caps].every((c) => m[c as (typeof CAPABILITY_FILTERS)[number]["key"]]))
        .filter((m) => !onlyShown || !m.hidden)
        .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.model_id.localeCompare(b.model_id)),
    }))
    .filter((p) => p.rows.length || (!words.length && !caps.size && !onlyShown));

  function select(model: LibraryModel | null) {
    setParams(model ? { model: modelKey(model) } : {}, { replace: true });
  }

  function toggleCap(key: string) {
    setCaps((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      <div role="search" className="flex flex-wrap items-center gap-2 rounded-xl bg-surface p-2 ring-1 ring-border">
        <label className="flex min-w-48 flex-1 items-center gap-2 rounded-lg border border-border-strong px-3 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
          <Search size={14} aria-hidden className="text-fg-muted" />
          <input
            aria-label={t("models.search")}
            placeholder={t("models.search_placeholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-9 w-full bg-transparent text-sm outline-none"
          />
        </label>
        <select
          aria-label={t("models.provider")}
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
          className="h-9 rounded-lg border border-border-strong bg-surface px-2 text-sm"
        >
          <option value="all">{t("models.all_providers")}</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {CAPABILITY_FILTERS.map(({ key, name }) => (
          <button
            key={key}
            type="button"
            aria-pressed={caps.has(key)}
            onClick={() => toggleCap(key)}
            className="rounded-full border border-border px-3 py-1 text-xs aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-medium aria-pressed:text-accent-strong"
          >
            {t(`models.filters.${name}`)}
          </button>
        ))}
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={onlyShown} onChange={(e) => setOnlyShown(e.target.checked)} />
          {t("models.only_shown")}
        </label>
      </div>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_26rem] 2xl:items-start">
        <div className="min-w-0 space-y-4">
          {groups.length === 0 && (
            <p className="rounded-xl bg-surface p-8 text-center text-fg-muted ring-1 ring-border">
              {t("models.no_match")}
            </p>
          )}
          {groups.map((p) => (
            <section key={p.id} aria-label={p.name} className="rounded-xl bg-surface ring-1 ring-border">
              <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
                <h2 className="font-semibold">{p.name}</h2>
                {!p.enabled && <span className="text-xs text-fg-muted">{t("models.provider_disabled")}</span>}
                <span className="text-xs text-fg-muted">
                  {t("models.shown", { shown: p.models.filter((m) => !m.hidden).length, total: p.models.length })}
                </span>
              </header>
              {p.error && <p className="px-3 py-2 text-sm text-danger">{t("models.unavailable", { error: p.error })}</p>}
              <ul>
                {p.rows.map((m) => (
                  <ModelRow
                    key={modelKey(m)}
                    model={m}
                    settings={settingsCount(savedByKey.get(modelKey(m)))}
                    selected={selected === m}
                    onSelect={() => select(m)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>

        {selected ? (
          <aside
            aria-label={t("models.card_of", { model: selected.model_id })}
            className="fixed inset-y-0 right-0 z-30 w-full overflow-y-auto bg-surface sm:max-w-md sm:shadow-pop sm:ring-1 sm:ring-border 2xl:sticky 2xl:top-[calc(var(--admin-header,0px)+1rem)] 2xl:right-auto 2xl:bottom-auto 2xl:z-auto 2xl:max-h-[calc(100dvh-var(--admin-header,0px)-2rem)] 2xl:max-w-none 2xl:rounded-xl 2xl:shadow-none"
          >
            <ModelDrawer
              key={modelKey(selected)}
              model={selected}
              saved={savedByKey.get(modelKey(selected)) ?? EMPTY}
              providerType={providers.find((p) => p.id === selected.provider_id)?.type ?? ""}
              onClose={() => select(null)}
            />
          </aside>
        ) : (
          <aside className="hidden rounded-xl bg-surface p-6 text-center text-sm text-fg-muted ring-1 ring-border 2xl:block">
            {t("models.choose")}
          </aside>
        )}
      </div>
    </div>
  );
}

function ModelRow({
  model,
  settings,
  selected,
  onSelect,
}: {
  model: LibraryModel;
  settings: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const star = useMutation({
    mutationFn: () => setFavorite(model.provider_id, model.model_id, !model.favorite),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["models"] });
    },
  });
  return (
    <li
      className={cn(
        "flex items-center gap-2 border-b border-border px-2 py-1.5 last:border-b-0 hover:bg-surface-hover",
        selected && "bg-accent-soft hover:bg-accent-soft",
      )}
    >
      <IconButton
        size="sm"
        label={model.favorite ? t("models.unfavorite", { model: model.model_id }) : t("models.favorite_on", { model: model.model_id })}
        aria-pressed={model.favorite}
        icon={<Star size={16} aria-hidden className={model.favorite ? "fill-current text-warning" : ""} />}
        onClick={() => star.mutate()}
      />
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-left"
      >
        <span className={cn("min-w-0 flex-1 basis-48", model.hidden && "text-fg-muted")}>
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-mono text-sm">{model.model_id}</span>
            {model.roles.includes("default") && <Badge tone="success">{t("models.badges.default")}</Badge>}
            {model.roles.includes("title") && <Badge tone="success">{t("models.badges.title")}</Badge>}
            {model.visibility !== "all" && <Badge>{t(`models.visibility.${model.visibility}`)}</Badge>}
            {model.manual && <Badge>{t("models.badges.manual")}</Badge>}
            {model.missing && <Badge tone="danger">{t("models.badges.missing")}</Badge>}
            {settings > 0 && (
              <Badge tone="accent">
                {t("models.settings_count", { count: settings })}
              </Badge>
            )}
          </span>
        </span>
        <span className="flex gap-1">
          {CAPABILITY_FILTERS.filter(({ key }) => model[key]).map(({ key, name }) => (
            <span key={key} className="rounded bg-surface-muted px-1.5 text-xs font-medium text-fg-muted">
              {t(`models.filters.${name}`)}
            </span>
          ))}
        </span>
        <span className="w-14 text-right text-xs text-fg-muted tabular-nums">{formatContext(model.context_length)}</span>
      </button>
    </li>
  );
}

function ModelDrawer({
  model,
  saved,
  providerType,
  onClose,
}: {
  model: LibraryModel;
  saved: DefaultSettings;
  /** "openai_compatible", "anthropic" or "google". */
  providerType: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["models"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "providers"] });
  };
  const failed = (error: Error) =>
    notify({ title: t("models.change_refused"), description: error.message, tone: "error" });
  const visibility = useMutation({
    mutationFn: (to: Visibility) => setModelVisibility(model.provider_id, model.model_id, to),
    onSettled: refresh,
    onError: failed,
  });
  const favorite = useMutation({
    mutationFn: (on: boolean) => setFavorite(model.provider_id, model.model_id, on),
    onSettled: refresh,
    onError: failed,
  });
  const role = useMutation({
    mutationFn: ({ which, on }: { which: "default" | "title"; on: boolean }) => {
      const choice = on
        ? { provider_id: model.provider_id, model_id: model.model_id }
        : { provider_id: null, model_id: null };
      return which === "default" ? setDefaultModelSetting(choice) : setTitleModel(choice);
    },
    onSettled: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: ["models", "default"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "default-model"] });
    },
    onError: failed,
  });
  const isDefault = model.roles.includes("default");
  const isTitle = model.roles.includes("title");

  return (
    <div className="text-fg">
      <header className="sticky top-0 z-10 flex items-start gap-3 border-b border-border bg-surface px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-mono text-base font-semibold" title={model.model_id}>
            {model.model_id}
          </h2>
          <p className="text-xs text-fg-muted">{model.provider_name}</p>
        </div>
        <IconButton label={t("models.close")} icon={<X size={16} aria-hidden />} onClick={onClose} />
      </header>
      {model.missing && (
        <p role="alert" className="mx-4 mt-3 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            {t(
              isDefault && isTitle
                ? "models.missing.both"
                : isDefault
                  ? "models.missing.default"
                  : isTitle
                    ? "models.missing.title"
                    : "models.missing.unused",
            )}
          </span>
        </p>
      )}
      <section aria-label={t("models.usage")} className="space-y-3 border-b border-border px-4 py-4">
        <h3 className="text-xs font-semibold tracking-wider text-fg-muted uppercase">{t("models.usage")}</h3>
        <Select
          label={t("models.offered_to")}
          value={model.visibility}
          hint={model.visibility === "hidden" ? t("models.hidden_hint") : undefined}
          onChange={(e) => visibility.mutate(e.target.value as Visibility)}
        >
          {VISIBILITIES.map((v) => (
            <option key={v} value={v}>
              {v === "all" ? t("models.visibility.everyone") : t(`models.visibility.${v}`)}
            </option>
          ))}
        </Select>
        <Switch
          label={t("models.favorite")}
          checked={model.favorite}
          onCheckedChange={(on) => favorite.mutate(on)}
        />
        <div>
          <p className="text-sm font-medium">{t("models.default_for")}</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={isDefault ? "primary" : "secondary"}
              aria-pressed={isDefault}
              onClick={() => role.mutate({ which: "default", on: !isDefault })}
            >
              {isDefault ? "✓ " : ""}{t("models.new_conversations")}
            </Button>
            <Button
              size="sm"
              variant={isTitle ? "primary" : "secondary"}
              aria-pressed={isTitle}
              onClick={() => role.mutate({ which: "title", on: !isTitle })}
            >
              {isTitle ? "✓ " : ""}{t("models.titles")}
            </Button>
          </div>
          <p className="mt-1.5 text-xs text-fg-muted">
            {t("models.titles_note")}
          </p>
        </div>
      </section>
      <section aria-label={t("models.defaults")} className="px-4 py-4">
        <h3 className="text-xs font-semibold tracking-wider text-fg-muted uppercase">
          {t("models.defaults_title")}
        </h3>
        <p className="mt-1 text-xs text-fg-muted">
          {t("models.defaults_note")}
        </p>
        <ModelForm model={model} saved={saved} providerType={providerType} />
      </section>
    </div>
  );
}
