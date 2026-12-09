import { useTranslation } from "react-i18next";
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAMED_TYPES } from "../artifacts/frameDocument.ts";
import ArtifactFrame from "./ArtifactFrame.tsx";
import ArtifactTable from "./ArtifactTable.tsx";
import Markdown from "./markdown/Markdown.tsx";

/** What an artifact looks like: HTML, SVG, diagrams and charts in an isolated frame; tables
 * and Markdown drawn by Llamatch from the text (no raw HTML); the other types later. */
export default function ArtifactPreview({
  type,
  content,
  title,
  inline = false,
}: {
  type: ArtifactType;
  content: string;
  title: string;
  /** In the thread: as tall as its content. */
  inline?: boolean;
}) {
  const { t } = useTranslation("chat");
  if (FRAMED_TYPES.has(type))
    return <ArtifactFrame type={type} content={content} title={title} fitContent={inline} />;
  if (type === "table")
    return (
      <div className={inline ? undefined : "h-full overflow-y-auto"}>
        <ArtifactTable content={content} title={title} />
      </div>
    );
  if (type === "markdown")
    return (
      <div className={inline ? undefined : "h-full overflow-y-auto"}>
        <Markdown>{content}</Markdown>
      </div>
    );
  return <p className="text-sm text-fg-muted">{t("artifact.no_preview")}</p>;
}
