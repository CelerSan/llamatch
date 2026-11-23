import { formatDate } from "../../i18n/format.ts";

import { Trans, useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link } from "react-router";
import { Collapsible } from "radix-ui";
import {
  AlertTriangle,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import {
  createMcpServer,
  deleteMcpServer,
  importMcpServers,
  listMcpServers,
  MCP_AVAILABLE_KEY,
  MCP_KEY,
  type McpServer,
  type McpServerInput,
  type McpTransport,
  switchMcpTool,
  testMcpServer,
  TRANSPORT_LABELS,
  updateMcpServer,
} from "../../api/mcp.ts";
import { listTools, type ToolMode, TOOLS_KEY } from "../../api/tools.ts";
import Badge from "../../components/ui/Badge.tsx";
import Button from "../../components/ui/Button.tsx";
import { cn } from "../../components/ui/cn.ts";
import DropdownMenu from "../../components/ui/DropdownMenu.tsx";
import IconButton from "../../components/ui/IconButton.tsx";
import Select from "../../components/ui/Select.tsx";
import Switch from "../../components/ui/Switch.tsx";
import TextArea from "../../components/ui/TextArea.tsx";
import TextField from "../../components/ui/TextField.tsx";
import { useToast } from "../../components/ui/toastContext.ts";

// Names of the tool modes: admin:mcp.modes.<mode>.

type HeaderRow = { key: number; name: string; value: string };

function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: MCP_KEY });
    void queryClient.invalidateQueries({ queryKey: MCP_AVAILABLE_KEY });
    void queryClient.invalidateQueries({ queryKey: TOOLS_KEY });
  };
}

/** Add or edit an HTTP server. Header values are never shown again: on an edit, new rows
 * replace the saved headers, « Retirer les en-têtes » removes them, otherwise they are kept. */
function ServerForm({ server, onDone }: { server?: McpServer; onDone: () => void }) {
  const { t } = useTranslation(["admin", "common"]);
  const refresh = useRefresh();
  const notify = useToast();
  const [name, setName] = useState(server?.name ?? "");
  const [transport, setTransport] = useState<McpTransport>(server?.transport ?? "auto");
  const [url, setUrl] = useState(server?.url ?? "");
  const [rows, setRows] = useState<HeaderRow[]>([]);
  const [clearHeaders, setClearHeaders] = useState(false);
  const save = useMutation({
    mutationFn: (input: McpServerInput) =>
      server ? updateMcpServer(server.id, input) : createMcpServer(input),
    onSuccess: (saved) => {
      refresh();
      notify({ title: t("mcp.saved", { name: saved.name }), description: t("mcp.saved_hint"), tone: "success" });
      onDone();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const filled = rows.filter((r) => r.name.trim());
    const headers = filled.length
      ? Object.fromEntries(filled.map((r) => [r.name.trim(), r.value]))
      : clearHeaders || !server
        ? {}
        : undefined;
    save.mutate({
      name: name.trim(),
      transport,
      url: url.trim(),
      ...(headers !== undefined ? { headers } : {}),
      enabled: server?.enabled ?? true,
    });
  }

  return (
    <form
      onSubmit={onSubmit}
      aria-label={server ? t("mcp.edit", { name: server.name }) : t("mcp.new")}
      className="space-y-4 rounded-xl bg-surface p-4 ring-1 ring-border"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label={t("mcp.name")} required value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <Select
          label={t("mcp.transport")}
          value={transport}
          onChange={(e) => setTransport(e.target.value as McpTransport)}
          hint={t("mcp.transport_hint")}
        >
          <option value="auto">{t("mcp.transport_auto")}</option>
          <option value="streamable_http">Streamable HTTP</option>
          <option value="sse">SSE</option>
        </Select>
      </div>
      <TextField
        label={t("mcp.address")}
        required
        placeholder={t("mcp.address_placeholder")}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("mcp.headers")}</legend>
        <p className="text-sm text-fg-muted">
          {t("mcp.headers_saved_note")}
          {server?.header_names.length
            ? t("mcp.headers_saved", { names: server.header_names.join(", ") })
            : ""}
        </p>
        {rows.map((row) => (
          <div key={row.key} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <TextField
              label={t("mcp.header_name")}
              placeholder="Authorization"
              value={row.name}
              onChange={(e) =>
                setRows((all) => all.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))
              }
            />
            <TextField
              label={t("mcp.header_value")}
              type="password"
              autoComplete="off"
              value={row.value}
              onChange={(e) =>
                setRows((all) => all.map((r) => (r.key === row.key ? { ...r, value: e.target.value } : r)))
              }
            />
            <IconButton
              label={t("mcp.remove_row")}
              icon={<Trash2 size={16} aria-hidden />}
              onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
            />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus size={16} aria-hidden />}
            onClick={() => setRows((all) => [...all, { key: Date.now(), name: "", value: "" }])}
          >
            {t("mcp.add_header")}
          </Button>
          {server && server.header_names.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={clearHeaders}
              onClick={() => setClearHeaders((v) => !v)}
            >
              {clearHeaders ? "✓ " : ""}{t("mcp.clear_headers")}
            </Button>
          )}
        </div>
      </fieldset>
      {save.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {save.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
        <Button type="submit" loading={save.isPending}>
          {t("common:actions.save")}
        </Button>
      </div>
    </form>
  );
}

/** The newest error, when it came after the last successful detection. */
function latestError(server: McpServer) {
  if (server.errors.length === 0) return null;
  const newest = [...server.errors].sort((a, b) => b.at.localeCompare(a.at))[0];
  if (server.tools_updated_at && server.tools_updated_at > newest.at) return null;
  return newest;
}

function ErrorsPanel({ errors }: { errors: McpServer["errors"] }) {
  const { t } = useTranslation(["admin", "common"]);
  const [all, setAll] = useState(false);
  const sorted = [...errors].sort((a, b) => b.at.localeCompare(a.at));
  const shown = all ? sorted : sorted.slice(0, 1);
  return (
    <div aria-label={t("mcp.errors_label")} role="group" className="rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-danger">
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle size={16} aria-hidden className="shrink-0" />
        <span className="flex-1">
          {t("mcp.errors_count", { count: errors.length })}
        </span>
        {errors.length > 1 && (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll((v) => !v)}
            className="rounded-sm text-xs font-medium underline-offset-2 hover:underline"
          >
            {all ? t("mcp.collapse") : t("mcp.show_all")}
          </button>
        )}
      </div>
      <ul className="mt-1.5 space-y-1 pl-6">
        {shown.map((e, index) => (
          <li key={`${e.at}-${index}`} className="text-xs break-words">
            <span className="opacity-80">{formatDate(e.at)} — </span>
            {e.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ServerCard({ server, modes }: { server: McpServer; modes: Map<string, ToolMode> }) {
  const { t } = useTranslation(["admin", "common"]);
  const refresh = useRefresh();
  const notify = useToast();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(server.tools.length <= 8);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const failed = (error: Error) =>
    notify({ title: t("mcp.change_refused"), description: error.message, tone: "error" });
  const test = useMutation({
    mutationFn: () => testMcpServer(server.id),
    onSuccess: (answer) => {
      setResult(answer);
      if (answer.ok) setToolsOpen(true);
      refresh();
    },
    onError: failed,
  });
  const enable = useMutation({
    mutationFn: (enabled: boolean) =>
      updateMcpServer(server.id, {
        name: server.name,
        transport: server.transport,
        url: server.url ?? "",
        enabled,
      }),
    onSuccess: refresh,
    onError: failed,
  });
  const tool = useMutation({
    mutationFn: ({ name, enabled }: { name: string; enabled: boolean }) =>
      switchMcpTool(server.id, name, enabled),
    onSuccess: refresh,
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: () => deleteMcpServer(server.id),
    onSuccess: () => {
      refresh();
      notify({ title: t("mcp.deleted", { name: server.name }), tone: "success" });
    },
    onError: failed,
  });

  if (editing)
    return (
      <li>
        <ServerForm server={server} onDone={() => setEditing(false)} />
      </li>
    );
  const stdio = server.kind === "stdio";
  const failing = (result !== null && !result.ok) || latestError(server) !== null;
  const active = server.tools.filter((item) => item.enabled).length;
  const address = stdio ? [server.command, ...server.args].join(" ") : (server.url ?? "");

  let status: ReactNode;
  if (stdio) status = <Badge tone="warning">{t("mcp.state.stdio")}</Badge>;
  else if (!server.enabled) status = <Badge>{t("mcp.state.disabled")}</Badge>;
  else if (failing) status = <Badge tone="danger" icon={<CircleAlert size={12} aria-hidden />}>{t("mcp.state.error")}</Badge>;
  else if (server.detected_transport)
    status = (
      <Badge tone="success" icon={<CircleCheck size={12} aria-hidden />}>
        {t("mcp.state.detected", { transport: TRANSPORT_LABELS[server.detected_transport], path: server.detected_path })}
      </Badge>
    );
  else status = <Badge>{t("mcp.state.untested")}</Badge>;

  return (
    <li>
      <section
        aria-label={t("mcp.server", { name: server.name })}
        className={cn(
          "overflow-hidden rounded-xl bg-surface ring-1 ring-border",
          !stdio && !server.enabled && "opacity-80",
        )}
      >
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold">{server.name}</h3>
              {status}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
              <span className="min-w-0 truncate font-mono" title={address}>
                {address}
              </span>
              {!stdio && (
                <span className="shrink-0 rounded-sm bg-surface-muted px-1.5 py-0.5">
                  {t("mcp.transport_value", { transport: TRANSPORT_LABELS[server.transport] })}
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {confirmDelete ? (
              <>
                <Button size="sm" variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                  {t("mcp.confirm_delete")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                  {t("common:actions.cancel")}
                </Button>
              </>
            ) : (
              <>
                {!stdio && (
                  <Switch
                    label={t("mcp.enabled")}
                    checked={server.enabled}
                    disabled={enable.isPending}
                    onCheckedChange={(on) => enable.mutate(on)}
                    className="mr-2"
                  />
                )}
                {!stdio && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<RefreshCw size={14} aria-hidden />}
                    loading={test.isPending}
                    onClick={() => test.mutate()}
                  >
                    {server.detected_transport ? t("mcp.redetect") : t("mcp.test")}
                  </Button>
                )}
                <DropdownMenu
                  align="end"
                  label={t("mcp.actions", { name: server.name })}
                  trigger={
                    <IconButton
                      size="sm"
                      label={t("mcp.more_actions", { name: server.name })}
                      icon={<MoreHorizontal size={16} />}
                    />
                  }
                  items={[
                    ...(stdio
                      ? []
                      : [{ label: t("common:actions.edit"), icon: <Pencil />, onSelect: () => setEditing(true) }, "separator" as const]),
                    { label: t("common:actions.delete"), icon: <Trash2 />, danger: true, onSelect: () => setConfirmDelete(true) },
                  ]}
                />
              </>
            )}
          </div>
        </div>

        {(result || server.errors.length > 0) && (
          <div className="space-y-2 px-4 pb-4">
            {result && (
              <p
                role="status"
                className={cn(
                  "rounded-lg px-3 py-2 text-sm",
                  result.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger",
                )}
              >
                {result.message}
              </p>
            )}
            {server.errors.length > 0 && <ErrorsPanel errors={server.errors} />}
          </div>
        )}

        {server.tools.length > 0 && (
          <Collapsible.Root open={toolsOpen} onOpenChange={setToolsOpen} className="group/mcptools border-t border-border">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-1.5">
              <Collapsible.Trigger className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-fg hover:bg-surface-hover">
                <ChevronRight
                  aria-hidden
                  size={16}
                  className="text-fg-muted transition-transform group-data-[state=open]/mcptools:rotate-90"
                />
                {t("mcp.available")}
                <span className="font-normal text-fg-muted">
                  · {active} / {server.tools.length}
                </span>
              </Collapsible.Trigger>
            </div>
            <Collapsible.Content className="collapsible-content">
              <p className="px-4 pb-2 text-xs text-fg-muted">
                <Trans
                  t={t}
                  i18nKey="mcp.tools_note"
                  components={{
                    tools: (
                      <Link
                        to="/admin/tools"
                        className="font-medium text-accent-strong underline-offset-2 hover:underline"
                      />
                    ),
                  }}
                />
              </p>
              <ul className="divide-y divide-border border-t border-border">
                {server.tools.map((item) => {
                  const mode = item.enabled ? modes.get(item.model_name) : undefined;
                  return (
                    <li key={item.name} className="flex items-center justify-between gap-3 px-4 py-2">
                      <div className="min-w-0 flex-1">
                        <p className={cn("font-mono text-sm", item.enabled ? "text-fg" : "text-fg-muted")}>{item.name}</p>
                        <p className="truncate text-xs text-fg-muted" title={item.description || undefined}>
                          {item.description || t("mcp.no_description")}
                        </p>
                      </div>
                      <span className="hidden shrink-0 text-xs text-fg-muted sm:inline">
                        {mode ? t("mcp.mode", { mode: t(`mcp.modes.${mode}`) }) : "—"}
                      </span>
                      <Switch
                        label={<span className="sr-only">{t("mcp.tool_switch", { name: item.name })}</span>}
                        checked={item.enabled}
                        disabled={tool.isPending}
                        onCheckedChange={(on) => tool.mutate({ name: item.name, enabled: on })}
                        className="gap-0"
                      />
                    </li>
                  );
                })}
              </ul>
            </Collapsible.Content>
          </Collapsible.Root>
        )}
      </section>
    </li>
  );
}

function ImportForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation(["admin", "common"]);
  const refresh = useRefresh();
  const notify = useToast();
  const [text, setText] = useState("");
  const run = useMutation({
    mutationFn: () => importMcpServers(text),
    onSuccess: (result) => {
      refresh();
      const parts = [
        result.created.length ? t("mcp.import_added", { names: result.created.join(", ") }) : t("mcp.import_none"),
        result.skipped.length ? t("mcp.import_skipped", { names: result.skipped.join(", ") }) : "",
        result.stdio.length ? t("mcp.import_stdio", { names: result.stdio.join(", ") }) : "",
      ].filter(Boolean);
      notify({ title: t("mcp.import_done"), description: parts.join(" ; "), tone: "success" });
      onDone();
    },
  });
  return (
    <form
      aria-label={t("mcp.import_form")}
      onSubmit={(e) => {
        e.preventDefault();
        run.mutate();
      }}
      className="space-y-3 rounded-xl bg-surface p-4 ring-1 ring-border"
    >
      <TextArea
        label={t("mcp.import_label")}
        rows={8}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'{\n  "mcpServers": {\n    "mon-serveur": { "url": "http://localhost:3333/mcp" }\n  }\n}'}
        hint={t("mcp.import_hint")}
      />
      {run.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {run.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
        <Button type="submit" loading={run.isPending} disabled={!text.trim()}>
          {t("mcp.import")}
        </Button>
      </div>
    </form>
  );
}

/** Administration > MCP (step 32c): the MCP servers whose tools the models may use. */
export default function McpPage() {
  const { t } = useTranslation(["admin", "common"]);
  const servers = useQuery({ queryKey: MCP_KEY, queryFn: listMcpServers });
  const [panel, setPanel] = useState<"add" | "import" | null>(null);
  // The mode of each tool (set in Administration > Outils), shown read-only here.
  const tools = useQuery({ queryKey: TOOLS_KEY, queryFn: listTools });
  const modes = new Map((tools.data ?? []).map((entry) => [entry.name, entry.mode]));
  return (
    <section className="space-y-4" aria-labelledby="mcp-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-2xl space-y-1">
          <h2 id="mcp-title" className="text-xl font-semibold tracking-tight">
            {t("mcp.title")}
          </h2>
          <p className="text-sm text-fg-muted">
            <Trans t={t} i18nKey="mcp.intro" components={{ strong: <strong /> }} />
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="sm" icon={<Upload size={16} aria-hidden />} onClick={() => setPanel("import")}>
            {t("mcp.import")}
          </Button>
          <Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => setPanel("add")} className="ml-1">
            {t("mcp.add")}
          </Button>
        </div>
      </div>
      {panel === "add" && <ServerForm onDone={() => setPanel(null)} />}
      {panel === "import" && <ImportForm onDone={() => setPanel(null)} />}
      {servers.isPending && <p className="text-fg-muted">{t("common:loading")}</p>}
      {servers.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {servers.error.message}
        </p>
      )}
      {servers.data?.length === 0 && panel === null && (
        <p className="rounded-xl border border-dashed border-border-strong p-6 text-center text-sm text-fg-muted">
          {t("mcp.none")}
        </p>
      )}
      {servers.data && servers.data.length > 0 && (
        <ul className="space-y-4">
          {servers.data.map((server) => (
            <ServerCard key={server.id} server={server} modes={modes} />
          ))}
        </ul>
      )}
    </section>
  );
}
