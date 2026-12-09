import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  type ArtifactDetail,
  type ArtifactVersionSummary,
  artifactDetailKeys,
  readArtifact,
} from "../api/artifacts.ts";
import Spinner from "../components/ui/Spinner.tsx";
import ArtifactDiff from "./ArtifactDiff.tsx";

/** The version shown compared with another one, the previous by default (step 38). */
export default function ArtifactCompare({
  artifact,
  versions,
}: {
  artifact: ArtifactDetail;
  versions: ArtifactVersionSummary[];
}) {
  const { t } = useTranslation("chat");
  const others = versions.filter((v) => v.number !== artifact.version);
  const [chosen, setChosen] = useState<number | null>(null);
  const previous = others.filter((v) => v.number < artifact.version).at(-1) ?? others[0];
  const other = chosen ?? previous?.number ?? null;
  const query = useQuery({
    queryKey: artifactDetailKeys.version(artifact.id, other),
    queryFn: () => readArtifact(artifact.id, other),
    enabled: other !== null,
  });
  if (other === null) return <p className="py-6 text-center text-sm text-fg-muted">{t("artifact.diff_alone")}</p>;
  const older = other < artifact.version ? query.data?.content : artifact.content;
  const newer = other < artifact.version ? artifact.content : query.data?.content;
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm text-fg-muted">
        {t("artifact.compare_with", { version: artifact.version })}
        <select
          value={other}
          onChange={(event) => setChosen(Number(event.target.value))}
          className="h-8 rounded-md border border-border bg-surface px-2 text-sm text-fg"
        >
          {others.map((v) => (
            <option key={v.number} value={v.number}>
              {t("artifact.version_option", { version: v.number })}
            </option>
          ))}
        </select>
      </label>
      {query.isPending && (
        <div className="flex justify-center py-6">
          <Spinner size={24} />
        </div>
      )}
      {query.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {query.error.message}
        </p>
      )}
      {older !== undefined && newer !== undefined && <ArtifactDiff older={older} newer={newer} />}
    </div>
  );
}
