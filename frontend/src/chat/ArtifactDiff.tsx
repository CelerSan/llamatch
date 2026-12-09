import { useTranslation } from "react-i18next";
import { useMemo } from "react";
import { foldUnchanged, lineDiff } from "../artifacts/lineDiff.ts";
import { cn } from "../components/ui/cn.ts";

/** What changed between two versions of an artifact, line by line (step 38). */
export default function ArtifactDiff({ older, newer }: { older: string; newer: string }) {
  const { t } = useTranslation("chat");
  const lines = useMemo(() => lineDiff(older, newer), [older, newer]);
  const added = lines.filter((l) => l.kind === "added").length;
  const removed = lines.filter((l) => l.kind === "removed").length;
  if (!added && !removed) return <p className="py-6 text-center text-sm text-fg-muted">{t("artifact.diff_same")}</p>;
  return (
    <div className="space-y-2">
      <p className="text-xs text-fg-muted">{t("artifact.diff_summary", { added, removed })}</p>
      <div className="overflow-x-auto rounded-lg border border-border font-mono text-xs leading-relaxed">
        {foldUnchanged(lines).map((block, index) =>
          block.kind === "hidden" ? (
            <p key={index} className="bg-surface-muted px-3 py-1 text-fg-muted">
              {t("artifact.diff_hidden", { count: block.count })}
            </p>
          ) : (
            <div key={index}>
              {block.lines.map((line, i) => (
                <div
                  key={i}
                  data-diff={line.kind}
                  className={cn(
                    "flex min-w-max",
                    line.kind === "added" && "bg-success-soft",
                    line.kind === "removed" && "bg-danger-soft",
                  )}
                >
                  <span aria-hidden className="w-10 shrink-0 select-none pr-2 text-right text-fg-muted">
                    {line.before ?? ""}
                  </span>
                  <span aria-hidden className="w-10 shrink-0 select-none pr-2 text-right text-fg-muted">
                    {line.after ?? ""}
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "w-4 shrink-0 select-none",
                      line.kind === "added" && "text-success",
                      line.kind === "removed" && "text-danger",
                    )}
                  >
                    {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}
                  </span>
                  {line.kind !== "same" && (
                    <span className="sr-only">
                      {line.kind === "added" ? t("artifact.diff_added") : t("artifact.diff_removed")}
                    </span>
                  )}
                  <span className="whitespace-pre pr-3 text-fg">{line.text || " "}</span>
                </div>
              ))}
            </div>
          ),
        )}
      </div>
    </div>
  );
}
