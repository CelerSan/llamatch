import i18n from "../../i18n/index.ts";

import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Plus, Search, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError } from "../../api/client.ts";
import {
  PRESETS,
  PROVIDER_TYPES,
  type ConnectionTest,
  type Preset,
  type Provider,
  type ProviderKind,
  type ProviderType,
  type Visibility,
  addManualModel,
  createProvider,
  deleteProvider,
  initialsOf,
  kindOf,
  listProviderModels,
  listProviders,
  PROVIDERS_KEY,
  removeManualModel,
  setAllModelsVisibility,
  setModelVisibility,
  testProvider,
  updateProvider,
} from "../../api/providers.ts";
import { LIBRARY_KEY } from "../../api/library.ts";
import Button from "../../components/ui/Button.tsx";
import ConfirmDialog, { type Question } from "../../components/ui/ConfirmDialog.tsx";
import { cn } from "../../components/ui/cn.ts";
import Dialog from "../../components/ui/Dialog.tsx";
import IconButton from "../../components/ui/IconButton.tsx";
import Select from "../../components/ui/Select.tsx";
import Switch from "../../components/ui/Switch.tsx";
import TextField from "../../components/ui/TextField.tsx";
import { useToast } from "../../components/ui/toastContext.ts";

const modelsKey = (id: number) => ["admin", "providers", id, "models"];

// Names: admin:providers.kinds.<kind> (lists), admin:providers.tags.<kind> (badges),
// admin:providers.visibility.<visibility>.
const VISIBILITIES: Visibility[] = ["all", "admins", "hidden"];

/** A preset's name: its brand, or « Compatible OpenAI » for any other server. */
const presetLabel = (preset: { label: string }) =>
  preset.label || i18n.t("admin:providers.presets.custom_label");

function messageOf(error: unknown) {
  return error instanceof ApiError ? error.message : i18n.t("common:errors.unexpected");
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Two letters on a coloured square, like the providers' logos (never their real logo). */
function ProviderBadge({ name, kind, large = false }: { name: string; kind: ProviderKind; large?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid shrink-0 place-items-center font-semibold",
        large ? "size-11 rounded-xl text-base" : "size-8 rounded-lg text-xs",
        kind === "local" && "bg-success-soft text-success",
        kind === "cloud" && "bg-accent-soft text-accent-strong",
        kind === "custom" && "bg-warning-soft text-warning",
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

type Status = { state: "testing" } | { state: "done"; result: ConnectionTest } | undefined;

function StatusDot({ provider, status }: { provider: Provider; status: Status }) {
  const tone = !provider.enabled
    ? "border border-border-strong"
    : status?.state === "testing"
      ? "bg-warning animate-pulse"
      : status?.state === "done"
        ? status.result.ok
          ? "bg-success"
          : "bg-danger"
        : "bg-border-strong";
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full", tone)} />;
}

function statusText(status: Status) {
  if (!status) return i18n.t("admin:providers.status.untested");
  if (status.state === "testing") return i18n.t("admin:providers.status.testing");
  const { result } = status;
  if (!result.ok) return i18n.t("admin:providers.status.error", { error: result.error });
  return i18n.t("admin:providers.status.connected", { count: result.model_count, ms: result.duration_ms });
}

// --- page ------------------------------------------------------------------------------

/** Administration > Fournisseurs: the providers on the left (grouped: local, cloud, other),
 * the selected one on the right (connection, models, deletion), and a window to add one
 * from presets. */
export default function ProvidersPage() {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const providers = useQuery({ queryKey: PROVIDERS_KEY, queryFn: listProviders });
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [statuses, setStatuses] = useState<Record<number, Status>>({});
  const list = providers.data ?? [];
  const wanted = Number(params.get("p"));
  const selected = list.find((p) => p.id === wanted) ?? list[0];

  function select(id: number) {
    setParams({ p: String(id) }, { replace: true });
  }

  async function runTest(provider: Provider) {
    setStatuses((s) => ({ ...s, [provider.id]: { state: "testing" } }));
    try {
      const result = await testProvider(provider.id);
      setStatuses((s) => ({ ...s, [provider.id]: { state: "done", result } }));
      void queryClient.invalidateQueries({ queryKey: modelsKey(provider.id) });
      void queryClient.invalidateQueries({ queryKey: ["models"] });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
    } catch (error) {
      const result = { ok: false, duration_ms: 0, model_count: 0, error: messageOf(error) };
      setStatuses((s) => ({ ...s, [provider.id]: { state: "done", result } }));
    }
  }

  if (providers.isPending) return <p className="text-fg-muted">{t("common:loading")}</p>;
  if (providers.isError) {
    return (
      <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
        {messageOf(providers.error)}
      </p>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
      <nav
        aria-label={t("providers.configured")}
        className="rounded-xl bg-surface p-2 ring-1 ring-border lg:sticky lg:top-[calc(var(--admin-header,0px)+1rem)]"
      >
        {(["local", "cloud", "custom"] as const).map((kind) => {
          const group = list.filter((p) => kindOf(p) === kind);
          if (!group.length && kind === "custom") return null;
          return (
            <div key={kind}>
              <p className="px-2 pt-3 pb-1 text-xs font-semibold tracking-wider text-fg-muted uppercase">
                {t(`providers.kinds.${kind}`)}
              </p>
              {group.length === 0 && <p className="px-2 text-sm text-fg-muted">{t("providers.none_in_group")}</p>}
              {group.map((provider) => {
                const status = statuses[provider.id];
                const sub = !provider.enabled
                  ? t("providers.state_disabled")
                  : status?.state === "done" && !status.result.ok
                    ? status.result.error
                    : hostOf(provider.base_url);
                return (
                  <button
                    key={provider.id}
                    type="button"
                    aria-current={provider.id === selected?.id ? "true" : undefined}
                    onClick={() => select(provider.id)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg p-2 text-left hover:bg-surface-hover",
                      provider.id === selected?.id && "bg-accent-soft hover:bg-accent-soft",
                      !provider.enabled && "opacity-60",
                    )}
                  >
                    <ProviderBadge name={provider.name} kind={kindOf(provider)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{provider.name}</span>
                      <span className="block truncate text-xs text-fg-muted">{sub}</span>
                    </span>
                    <StatusDot provider={provider} status={status} />
                  </button>
                );
              })}
            </div>
          );
        })}
        <Button
          variant="secondary"
          className="mt-3 w-full"
          icon={<Plus size={16} aria-hidden />}
          onClick={() => setAdding(true)}
        >
          {t("providers.add")}
        </Button>
      </nav>

      {selected ? (
        <ProviderDetail
          key={selected.id}
          provider={selected}
          status={statuses[selected.id]}
          onTest={() => void runTest(selected)}
        />
      ) : (
        <div className="rounded-xl bg-surface p-10 text-center ring-1 ring-border">
          <p className="text-fg-muted">{t("providers.none")}</p>
          <Button className="mt-4" icon={<Plus size={16} aria-hidden />} onClick={() => setAdding(true)}>
            {t("providers.add")}
          </Button>
        </div>
      )}

      <AddProviderDialog
        open={adding}
        onOpenChange={setAdding}
        onAdded={(provider) => {
          select(provider.id);
          void runTest(provider);
        }}
      />
    </div>
  );
}

// --- adding ----------------------------------------------------------------------------

function AddProviderDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (provider: Provider) => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const [preset, setPreset] = useState<Preset | null>(null);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const create = useMutation({
    mutationFn: () =>
      createProvider({
        name: name.trim(),
        type: preset?.type ?? "openai_compatible",
        base_url: baseUrl.trim(),
        enabled: true,
        ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
      }),
    onSuccess: (provider) => {
      void queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY });
      close(false);
      onAdded(provider);
    },
  });

  function choose(next: Preset) {
    setPreset(next);
    setName(next.name);
    setBaseUrl(next.url);
    setApiKey("");
    create.reset();
  }

  function close(next: boolean) {
    if (!next) setPreset(null);
    onOpenChange(next);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={preset ? t("providers.add_preset", { name: presetLabel(preset) }) : t("providers.add")}
      description={preset ? t(`providers.presets.${preset.id}`) : t("providers.choose_type")}
      className="max-w-2xl"
    >
      {preset ? (
        <form onSubmit={onSubmit} className="space-y-3">
          <TextField label={t("providers.name")} value={name} required onChange={(e) => setName(e.target.value)} />
          <TextField
            label={t("providers.address")}
            value={baseUrl}
            required
            placeholder="http://localhost:8080/v1"
            onChange={(e) => setBaseUrl(e.target.value)}
          />
          <TextField
            label={preset.kind === "cloud" ? t("providers.key") : t("providers.key_optional")}
            type="password"
            autoComplete="off"
            value={apiKey}
            placeholder={preset.kind === "cloud" ? "" : t("providers.key_empty_hint")}
            hint={
              preset.keyUrl ? (
                <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer" className="text-accent underline">
                  {t("providers.get_key")}
                </a>
              ) : undefined
            }
            onChange={(e) => setApiKey(e.target.value)}
          />
          {create.isError && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {messageOf(create.error)}
            </p>
          )}
          <div className="flex justify-between gap-2 pt-2">
            <Button variant="ghost" type="button" onClick={() => setPreset(null)}>
              {t("providers.back")}
            </Button>
            <Button type="submit" loading={create.isPending}>
              {t("providers.add_and_test")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
          {(
            [
              ["local", t("providers.sections.local")],
              ["cloud", t("providers.sections.cloud")],
              ["custom", t("providers.sections.custom")],
            ] as const
          ).map(([kind, title]) => (
            <section key={kind} aria-label={title}>
              <h2 className="mb-2 text-xs font-semibold tracking-wider text-fg-muted uppercase">
                {title}
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {PRESETS.filter((p) => p.kind === kind).map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => choose(p)}
                    className="flex items-start gap-2.5 rounded-lg border border-border p-2.5 text-left hover:border-accent hover:bg-accent-soft"
                  >
                    <ProviderBadge name={p.name || p.label} kind={p.kind} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{presetLabel(p)}</span>
                      <span className="block text-xs text-fg-muted">{t(`providers.presets.${p.id}`)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </Dialog>
  );
}

// --- one provider -----------------------------------------------------------------------

function ProviderDetail({
  provider,
  status,
  onTest,
}: {
  provider: Provider;
  status: Status;
  onTest: () => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const kind = kindOf(provider);
  const preset = PRESETS.find((p) => p.url && p.url === provider.base_url);
  const [name, setName] = useState(provider.name);
  const [type, setType] = useState<ProviderType>(provider.type);
  const [baseUrl, setBaseUrl] = useState(provider.base_url);
  const [newKey, setNewKey] = useState<string | null>(null); // null: keep the saved key
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);

  const update = useMutation({
    mutationFn: (changes: Parameters<typeof updateProvider>[1]) => updateProvider(provider.id, changes),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (error) => notify({ title: t("providers.change_refused"), description: messageOf(error), tone: "error" }),
  });
  const remove = useMutation({
    mutationFn: () => deleteProvider(provider.id),
    onSuccess: () => {
      setConfirmDelete(false);
      void queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["models"] });
      notify({ title: t("providers.deleted", { name: provider.name }), tone: "success" });
    },
  });

  const connectionChanged = type !== provider.type || baseUrl.trim() !== provider.base_url || newKey !== null;

  function saveName() {
    const trimmed = name.trim();
    if (!trimmed) return setName(provider.name);
    if (trimmed !== provider.name) update.mutate({ name: trimmed });
  }

  function saveConnection(event: FormEvent) {
    event.preventDefault();
    update.mutate(
      {
        type,
        base_url: baseUrl.trim(),
        ...(newKey !== null ? { api_key: newKey.trim() || null } : {}),
      },
      {
        onSuccess: () => {
          setNewKey(null);
          onTest();
        },
      },
    );
  }

  return (
    <article aria-label={provider.name} className="min-w-0 space-y-4">
      <header className="flex items-center gap-3">
        <ProviderBadge name={provider.name} kind={kind} large />
        <div className="min-w-0 flex-1">
          <input
            aria-label={t("providers.provider_name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setName(provider.name);
            }}
            className="-ml-1.5 w-full rounded-md border border-transparent bg-transparent px-1.5 text-xl font-semibold outline-none hover:border-border focus:border-accent"
          />
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-fg-muted">
            <span className="rounded-full bg-surface-muted px-2 py-0.5 font-medium">{t(`providers.tags.${kind}`)}</span>
            <span>{t(`providers.types.${provider.type}`)}</span>
            {preset?.keyUrl && (
              <a
                href={preset.keyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-accent hover:underline"
              >
                {t("providers.get_key_link")} <ExternalLink size={12} aria-hidden />
              </a>
            )}
          </p>
        </div>
        <Switch
          label={provider.enabled ? t("providers.state_enabled") : t("providers.state_disabled")}
          checked={provider.enabled}
          onCheckedChange={(enabled) => update.mutate({ enabled })}
        />
      </header>

      <form
        onSubmit={saveConnection}
        aria-label={t("providers.connection")}
        className="space-y-4 rounded-xl bg-surface p-4 ring-1 ring-border"
      >
        <h2 className="font-semibold">{t("providers.connection")}</h2>
        <Select label={t("providers.api_type")} value={type} onChange={(e) => setType(e.target.value as ProviderType)}>
          {PROVIDER_TYPES.map((value) => (
            <option key={value} value={value}>
              {t(`providers.types.${value}`)}
            </option>
          ))}
        </Select>
        <TextField
          label={t("providers.address")}
          value={baseUrl}
          required
          onChange={(e) => setBaseUrl(e.target.value)}
        />
        {newKey === null ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t("providers.key")}</p>
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-muted px-3 py-1.5">
              {provider.has_api_key ? (
                <>
                  <code className="text-sm">••••••••{provider.api_key_last4}</code>
                  <span className="text-xs font-medium text-success">{t("providers.key_saved")}</span>
                </>
              ) : (
                <span className="text-sm text-fg-muted">{t("providers.no_key")}</span>
              )}
              <span className="flex-1" />
              <Button size="sm" variant="secondary" type="button" onClick={() => setNewKey("")}>
                {provider.has_api_key ? t("providers.replace_key") : t("providers.add_key")}
              </Button>
              {provider.has_api_key && (
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  onClick={() =>
                    setQuestion({
                      title: t("providers.remove_key_title", { name: provider.name }),
                      text: t("providers.remove_key_text"),
                      yes: t("providers.remove_key"),
                      danger: true,
                      action: () => update.mutate({ api_key: null }),
                    })
                  }
                >
                  {t("providers.remove_key")}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-end gap-2">
            <TextField
              label={t("providers.new_key")}
              type="password"
              autoComplete="off"
              autoFocus
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              className="font-mono"
            />
            <Button variant="ghost" type="button" onClick={() => setNewKey(null)}>
              {t("common:actions.cancel")}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          {connectionChanged ? (
            <Button type="submit" loading={update.isPending}>
              {t("providers.save_and_test")}
            </Button>
          ) : (
            <Button
              type="button"
              loading={status?.state === "testing"}
              disabled={!provider.enabled}
              onClick={onTest}
            >
              {t("providers.test")}
            </Button>
          )}
          <p
            role="status"
            className={cn(
              "flex min-w-0 items-center gap-2 text-sm",
              status?.state === "done" ? (status.result.ok ? "text-success" : "text-danger") : "text-fg-muted",
            )}
          >
            <StatusDot provider={provider} status={status} />
            {connectionChanged ? t("providers.unsaved") : statusText(status)}
          </p>
        </div>
      </form>

      <ProviderModels provider={provider} />

      <div className="flex justify-end">
        <Button variant="danger" onClick={() => setConfirmDelete(true)}>
          {t("providers.delete")}
        </Button>
      </div>
      <ConfirmDialog question={question} onClose={() => setQuestion(null)} />
      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("providers.delete_title", { name: provider.name })}
        description={t("providers.delete_text")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
              {t("providers.delete_yes")}
            </Button>
          </>
        }
      >
        {remove.isError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {messageOf(remove.error)}
          </p>
        )}
      </Dialog>
    </article>
  );
}

// --- models of a provider ----------------------------------------------------------------

function ProviderModels({ provider }: { provider: Provider }) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const [filter, setFilter] = useState("");
  const [manual, setManual] = useState("");
  const models = useQuery({
    queryKey: modelsKey(provider.id),
    queryFn: () => listProviderModels(provider.id),
    enabled: provider.enabled,
    retry: false,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: modelsKey(provider.id) });
    void queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["models"] });
  };
  const failed = (error: Error) =>
    notify({ title: t("providers.change_refused"), description: messageOf(error), tone: "error" });
  const visibility = useMutation({
    mutationFn: ({ id, to }: { id: string; to: Visibility }) => setModelVisibility(provider.id, id, to),
    onSettled: refresh,
    onError: failed,
  });
  const all = useMutation({
    mutationFn: (action: "show" | "hide") => setAllModelsVisibility(provider.id, action),
    onSettled: refresh,
    onError: failed,
  });
  const add = useMutation({
    mutationFn: (id: string) => addManualModel(provider.id, id),
    onSuccess: () => setManual(""),
    onSettled: refresh,
    onError: failed,
  });
  const removeManual = useMutation({
    mutationFn: (id: string) => removeManualModel(provider.id, id),
    onSettled: refresh,
    onError: failed,
  });

  const list = models.data ?? [];
  const shown = list.filter((m) => m.visibility !== "hidden").length;
  const words = filter.trim().toLowerCase();
  const rows = list.filter((m) => m.id.toLowerCase().includes(words));

  return (
    <section aria-label={t("providers.models")} className="space-y-3 rounded-xl bg-surface p-4 ring-1 ring-border">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {t("providers.models")}
          {models.isSuccess && (
            <span className="ml-2 text-sm font-normal text-fg-muted">
              {t("providers.models_shown", { shown, total: list.length })}
            </span>
          )}
        </h2>
        {list.length > 0 && (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" loading={all.isPending && all.variables === "show"} onClick={() => all.mutate("show")}>
              {t("providers.show_all")}
            </Button>
            <Button size="sm" variant="ghost" loading={all.isPending && all.variables === "hide"} onClick={() => all.mutate("hide")}>
              {t("providers.hide_all")}
            </Button>
          </div>
        )}
      </div>
      {!provider.enabled ? (
        <p className="text-sm text-fg-muted">{t("providers.disabled")}</p>
      ) : models.isPending ? (
        <p className="text-sm text-fg-muted">{t("providers.models_loading")}</p>
      ) : models.isError ? (
        <p className="text-sm text-danger">{t("providers.models_unavailable", { error: messageOf(models.error) })}</p>
      ) : (
        <>
          {list.length > 5 && (
            <label className="flex items-center gap-2 rounded-lg border border-border-strong px-3">
              <Search size={14} aria-hidden className="text-fg-muted" />
              <input
                aria-label={t("providers.filter")}
                placeholder={t("providers.filter_placeholder")}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="h-9 w-full bg-transparent text-sm outline-none"
              />
            </label>
          )}
          {list.length === 0 && (
            <p className="text-sm text-fg-muted">{t("providers.none_listed")}</p>
          )}
          <ul aria-label={t("providers.models_of", { name: provider.name })} className="max-h-96 divide-y divide-border overflow-y-auto">
            {rows.map((m) => (
              <li key={m.id} className="flex items-center gap-2 py-1.5">
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate font-mono text-sm",
                    m.visibility === "hidden" && "text-fg-muted",
                  )}
                  title={m.id}
                >
                  {m.id}
                </span>
                {m.manual && (
                  <>
                    <span className="rounded bg-surface-muted px-1.5 text-xs text-fg-muted">{t("providers.manual")}</span>
                    <IconButton
                      size="sm"
                      label={t("providers.remove_model", { id: m.id })}
                      icon={<X size={14} aria-hidden />}
                      onClick={() => removeManual.mutate(m.id)}
                    />
                  </>
                )}
                <select
                  aria-label={t("providers.visibility_of", { id: m.id })}
                  value={m.visibility}
                  onChange={(e) => visibility.mutate({ id: m.id, to: e.target.value as Visibility })}
                  className="h-8 rounded-md border border-border-strong bg-surface px-2 text-sm"
                >
                  {VISIBILITIES.map((v) => (
                    <option key={v} value={v}>
                      {t(`providers.visibility.${v}`)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
          {list.length > 0 && rows.length === 0 && <p className="text-sm text-fg-muted">{t("providers.no_result")}</p>}
          <p className="text-xs text-fg-muted">
            {t("providers.hidden_note")}
          </p>
        </>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (manual.trim()) add.mutate(manual.trim());
        }}
      >
        <input
          aria-label={t("providers.manual_id")}
          placeholder={t("providers.manual_placeholder")}
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          className="h-9 min-w-0 flex-1 rounded-lg border border-border-strong bg-surface px-3 font-mono text-sm outline-none focus:border-accent"
        />
        <Button type="submit" variant="secondary" loading={add.isPending}>
          {t("providers.manual_add")}
        </Button>
      </form>
    </section>
  );
}
