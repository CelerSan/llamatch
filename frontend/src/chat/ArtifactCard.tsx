import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import {
  Atom,
  ChartColumn,
  Code,
  Eye,
  EyeOff,
  FileCode,
  FileText,
  Image,
  MessageSquareCode,
  Shapes,
  Table,
  TriangleAlert,
  Workflow,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { artifactDetailKeys, type ArtifactType, readArtifact } from "../api/artifacts.ts";
import { hasPreview } from "../artifacts/frameDocument.ts";
import Badge from "../components/ui/Badge.tsx";
import { cn } from "../components/ui/cn.ts";
import Spinner from "../components/ui/Spinner.tsx";
import ArtifactPreview from "./ArtifactPreview.tsx";
import { useArtifactPanel } from "./artifactPanelContext.ts";
import { useArtifactProblem } from "./artifactProblemsContext.ts";
import { useArtifacts } from "./artifactsContext.ts";

const ICONS: Record<ArtifactType, ReactNode> = {
  html: <FileCode size={20} aria-hidden />,
  svg: <Image size={20} aria-hidden />,
  mermaid: <Workflow size={20} aria-hidden />,
  chartjs: <ChartColumn size={20} aria-hidden />,
  vegalite: <ChartColumn size={20} aria-hidden />,
  react: <Atom size={20} aria-hidden />,
  table: <Table size={20} aria-hidden />,
  markdown: <FileText size={20} aria-hidden />,
  code: <Code size={20} aria-hidden />,
};

type ArtifactCardProps = {
  id: string;
  /** The version this answer wrote or points to. */
  version?: number;
  /** Set while the model writes it: what is known so far. */
  writing?: { title: string; type: ArtifactType | null; chars: number };
};

/** The preview of one version below its card (« Afficher ici »), as tall as its content. */
function InlinePreview({ id, version, title }: { id: string; version: number; title: string }) {
  const { t } = useTranslation("chat");
  const detail = useQuery({
    queryKey: artifactDetailKeys.version(id, version),
    queryFn: () => readArtifact(id, version),
  });
  if (detail.isPending) return <Spinner size={20} />;
  if (detail.isError)
    return <p className="text-sm text-danger">{t("artifact.load_failed", { error: detail.error.message })}</p>;
  return (
    <ArtifactPreview type={detail.data.type} content={detail.data.content} title={title} inline />
  );
}

/** An artifact in the thread, in place of its content (step 34). A click opens it in the
 * side panel; « Afficher ici » shows its preview in the thread (step 35). */
export default function ArtifactCard({ id, version, writing }: ArtifactCardProps) {
  const { t, i18n } = useTranslation("chat");
  const known = useArtifacts().get(id);
  const panel = useArtifactPanel();
  const [inline, setInline] = useState(false);
  // Step 36b: still wrong after the checks (and the automatic correction, if on).
  const problem = useArtifactProblem(id, version);
  const title = writing?.title ?? known?.title;
  const type = writing?.type ?? known?.type ?? null;
  const incomplete = !!version && !!known?.incomplete_versions?.includes(version);
  const icon = type ? ICONS[type] : <Shapes size={20} aria-hidden />;
  const openable = !writing && !!known && !!panel;
  const isOpen = openable && panel.shown?.id === id && (panel.shown.version ?? known.latest_version) === (version ?? known.latest_version);
  const inlineable = !writing && !!known && version !== undefined && type !== null && hasPreview(type);
  const label = t("artifact.label", { title: title ?? id });

  const body = (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
        {writing ? <Spinner size={20} label={null} /> : icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg">
          {title !== undefined ? t("artifact.title", { title }) : t("artifact.unknown")}
        </span>
        <span className="block truncate text-xs text-fg-muted">
          {writing
            ? t("artifact.writing", { chars: writing.chars.toLocaleString(i18n.language) })
            : [type ? t(`artifact.types.${type}`) : null, id].filter(Boolean).join(" · ")}
        </span>
      </span>
      {incomplete && <Badge tone="warning">{t("artifact.incomplete")}</Badge>}
      {version !== undefined && !writing && <Badge>{t("artifact.version", { version })}</Badge>}
    </>
  );

  return (
    <div role="group" aria-label={label} data-artifact-id={id} className="my-3 space-y-2">
      <div
        className={cn(
          "flex items-center gap-1 rounded-xl border bg-surface pr-2 transition-colors",
          isOpen ? "border-accent" : "border-border",
        )}
      >
        {openable ? (
          <button
            type="button"
            onClick={() => panel.open(id, version ?? null)}
            aria-label={t("artifact.open", { title: title ?? id })}
            aria-pressed={isOpen}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-surface-hover"
          >
            {body}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">{body}</div>
        )}
        {inlineable && (
          <button
            type="button"
            onClick={() => setInline((v) => !v)}
            aria-expanded={inline}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            {inline ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
            <span className="max-md:sr-only">{inline ? t("artifact.hide_here") : t("artifact.show_here")}</span>
          </button>
        )}
        {openable && panel.ask && (
          <button
            type="button"
            onClick={() => panel.ask?.(id)}
            aria-label={t("artifact.ask_change_of", { title: title ?? id })}
            title={t("artifact.ask_change")}
            className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <MessageSquareCode size={16} aria-hidden />
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("artifact.problem", { error: problem })}</span>
        </p>
      )}
      {inline && inlineable && <InlinePreview id={id} version={version} title={title ?? id} />}
    </div>
  );
}
