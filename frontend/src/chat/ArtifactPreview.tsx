import { useTranslation } from "react-i18next";
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAMED_TYPES } from "../artifacts/frameDocument.ts";
import ArtifactFrame from "./ArtifactFrame.tsx";
import Markdown from "./markdown/Markdown.tsx";

/** What an artifact looks like: HTML and SVG in an isolated frame, Markdown as text (the
 * chat's renderer: no raw HTML), the other types later. */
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
  if (type === "markdown")
    return (
      <div className={inline ? undefined : "h-full overflow-y-auto"}>
        <Markdown>{content}</Markdown>
      </div>
    );
  return <p className="text-sm text-fg-muted">{t("artifact.no_preview")}</p>;
}
