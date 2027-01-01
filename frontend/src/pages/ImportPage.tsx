import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, FileUp, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { conversationKeys } from "../api/conversations.ts";
import { getIndexSettings, indexSettingsKey, isIndexing } from "../api/documents.ts";
import { importFile, type ImportReport, isArchive } from "../api/imports.ts";
import { PERSONAS_KEY } from "../api/personas.ts";
import { WORKSPACES_KEY } from "../api/workspaces.ts";
import DropZone from "../chat/DropZone.tsx";
import Button from "../components/ui/Button.tsx";
import Select from "../components/ui/Select.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { conversationPath, homePath, workspaceSettingsPath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";

type Result = { key: number; name: string; report?: ImportReport; error?: string };

const COUNTS = ["conversations", "messages", "artifacts", "documents", "personas", "attachments"] as const;

/** What becomes of the imported documents: it depends on the workspace they are in. */
function IndexingNote({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation("imports");
  const { data } = useQuery({
    queryKey: indexSettingsKey(workspaceId),
    queryFn: () => getIndexSettings(workspaceId),
  });
  if (!data) return null;
  if (isIndexing(data)) return <p className="text-sm text-fg-muted">{t("indexing")}</p>;
  return (
    <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
      {t("not_indexed")}{" "}
      <Link to={workspaceSettingsPath(workspaceId)} className="font-medium underline">
        {t("open_settings")}
      </Link>
    </p>
  );
}

/** What a file brought, or why it was refused. */
function ResultCard({ result }: { result: Result }) {
  const { t } = useTranslation("imports");
  const { name, report, error } = result;
  if (!report) {
    return (
      <li role="alert" className="flex items-start gap-3 rounded-xl bg-danger-soft p-4 text-danger">
        <CircleAlert size={20} aria-hidden className="mt-0.5 shrink-0" />
        <div className="min-w-0 space-y-1">
          <p className="font-medium break-words">{t("refused", { name })}</p>
          <p className="text-sm break-words">{error}</p>
        </div>
      </li>
    );
  }
  return (
    <li className="space-y-3 rounded-xl bg-surface p-4 ring-1 ring-border">
      <div className="flex items-start gap-3">
        <CircleCheck size={20} aria-hidden className="mt-0.5 shrink-0 text-success" />
        <div className="min-w-0">
          <p className="font-medium break-words">{t("imported", { name })}</p>
          <p className="text-sm break-words text-fg-muted">
            {t(report.workspace_created ? "in_new" : "in_existing", { name: report.workspace_name })}
          </p>
        </div>
      </div>
      <ul aria-label={t("report")} className="flex flex-wrap gap-2 text-sm">
        {COUNTS.filter((kind) => report[kind] > 0).map((kind) => (
          <li key={kind} className="rounded-md bg-surface-muted px-2 py-1">
            {t(`counts.${kind}`, { count: report[kind] })}
          </li>
        ))}
      </ul>
      {report.documents > 0 && <IndexingNote workspaceId={report.workspace_id} />}
      {report.warnings.map((warning) => (
        <p
          key={warning}
          className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning"
        >
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{warning}</span>
        </p>
      ))}
      <Link
        to={
          report.conversation_id
            ? conversationPath(report.workspace_id, report.conversation_id)
            : homePath(report.workspace_id)
        }
        className="inline-block text-sm font-medium text-accent underline underline-offset-2 hover:text-accent-hover"
      >
        {t(report.conversation_id ? "open_conversation" : "open_workspace")}
      </Link>
    </li>
  );
}

/** « Importer » (/import, step 66): exported conversations (JSON) and workspaces (ZIP), dropped
 * or chosen. They are added beside what exists, never in its place. */
export default function ImportPage() {
  const { t } = useTranslation("imports");
  const queryClient = useQueryClient();
  const { workspaces, active, isLoading } = useWorkspaces();
  const picker = useRef<HTMLInputElement>(null);
  const [destination, setDestination] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const nextKey = useRef(0);

  async function importAll(files: File[]) {
    for (const file of files) {
      setCurrent(file.name);
      const result: Result = { key: nextKey.current++, name: file.name };
      try {
        // Automatic: a conversation joins the workspace being used.
        const target = destination || ((await isArchive(file)) ? null : (active?.id ?? null));
        result.report = await importFile(file, target);
        // Known before its link is shown: opening a workspace not in the list goes back home.
        if (result.report.workspace_created)
          await queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY });
      } catch (error) {
        result.error = error instanceof Error ? error.message : String(error);
      }
      setResults((found) => [result, ...found]);
    }
    setCurrent(null);
    for (const queryKey of [conversationKeys.list, WORKSPACES_KEY, PERSONAS_KEY])
      void queryClient.invalidateQueries({ queryKey });
  }

  const busy = current !== null;
  return (
    <div className="max-w-3xl space-y-6 pt-4 xl:pt-8">
      <div className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-fg-muted">{t("text")}</p>
      </div>
      <Select
        label={t("destination")}
        hint={t("destination_hint")}
        value={destination}
        disabled={busy}
        onChange={(event) => setDestination(event.target.value)}
      >
        <option value="">{t("automatic")}</option>
        {workspaces.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
          </option>
        ))}
      </Select>
      <DropZone onFiles={(files) => void importAll(files)} hint={t("accepted")} disabled={busy || isLoading}>
        <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-border-strong bg-surface px-4 py-12 text-center">
          {busy ? (
            <div role="status" className="flex flex-col items-center gap-3">
              <Spinner size={32} label={null} />
              <p className="break-all">{t("running", { name: current })}</p>
            </div>
          ) : (
            <>
              <FileUp size={32} aria-hidden className="text-fg-muted" />
              <p className="font-medium">{t("drop")}</p>
              <p className="text-sm text-fg-muted">{t("accepted")}</p>
              <Button disabled={isLoading} onClick={() => picker.current?.click()}>{t("choose")}</Button>
            </>
          )}
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            accept=".json,.zip,application/json,application/zip"
            aria-label={t("choose")}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = ""; // the same file can be chosen again
              if (files.length) void importAll(files);
            }}
          />
        </div>
      </DropZone>
      {results.length > 0 && (
        <ul aria-label={t("results")} className="space-y-3">
          {results.map((result) => (
            <ResultCard key={result.key} result={result} />
          ))}
        </ul>
      )}
    </div>
  );
}
