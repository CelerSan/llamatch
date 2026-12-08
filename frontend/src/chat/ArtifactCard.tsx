import { useTranslation } from "react-i18next";
import {
  Atom,
  ChartColumn,
  Code,
  FileCode,
  FileText,
  Image,
  Shapes,
  Table,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import type { ArtifactType } from "../api/artifacts.ts";
import Badge from "../components/ui/Badge.tsx";
import Spinner from "../components/ui/Spinner.tsx";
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

/** An artifact in the thread, in place of its content (step 34). The preview comes with
 * step 35: for now, a card with its kind, its title and its version. */
export default function ArtifactCard({ id, version, writing }: ArtifactCardProps) {
  const { t, i18n } = useTranslation("chat");
  const known = useArtifacts().get(id);
  const title = writing?.title ?? known?.title;
  const type = writing?.type ?? known?.type ?? null;
  const incomplete = !!version && !!known?.incomplete_versions?.includes(version);
  const icon = type ? ICONS[type] : <Shapes size={20} aria-hidden />;
  return (
    <div
      role="group"
      aria-label={t("artifact.label", { title: title ?? id })}
      data-artifact-id={id}
      className="my-3 flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
        {writing ? <Spinner size={20} label={null} /> : icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg">
          {title !== undefined ? t("artifact.title", { title }) : t("artifact.unknown")}
        </p>
        <p className="truncate text-xs text-fg-muted">
          {writing
            ? t("artifact.writing", { chars: writing.chars.toLocaleString(i18n.language) })
            : [type ? t(`artifact.types.${type}`) : null, id].filter(Boolean).join(" · ")}
        </p>
      </div>
      {incomplete && <Badge tone="warning">{t("artifact.incomplete")}</Badge>}
      {version !== undefined && !writing && (
        <Badge>{t("artifact.version", { version })}</Badge>
      )}
    </div>
  );
}
