import { FileText, Files, Globe, TriangleAlert } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import CollapsibleBlock from "../components/ui/CollapsibleBlock.tsx";
import DocumentPreview from "../documents/DocumentPreview.tsx";
import { passagePlace } from "../documents/passagePlace.ts";
import { citedNumbers, type Source, SourcesContext, useSources } from "./citations.ts";

/** Gives an answer its sources (step 48), and shows the one clicked in its document. */
export function SourcesProvider({ sources, children }: { sources: Source[]; children: ReactNode }) {
  const [opened, setOpened] = useState<Source | null>(null);
  const value = useMemo(() => ({ sources, open: setOpened }), [sources]);
  return (
    <SourcesContext.Provider value={value}>
      {children}
      {opened && (
        <DocumentPreview
          document={{ id: opened.document_id, name: opened.name }}
          passage={opened}
          onClose={() => setOpened(null)}
        />
      )}
    </SourcesContext.Provider>
  );
}

/** « Documents consultés »: every passage given to the model, folded away. */
export function ConsultedDocuments({ error }: { error: string | null }) {
  const { t } = useTranslation("chat");
  const documents = useTranslation("documents");
  const { sources, open } = useSources();
  if (error) {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
        <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
        <span>{t("sources.failed", { error })}</span>
      </p>
    );
  }
  if (!sources.length) return null;
  return (
    <CollapsibleBlock
      title={t("sources.consulted", { count: sources.length })}
      icon={<Files size={16} aria-hidden />}
    >
      <ol aria-label={t("sources.list")} className="space-y-1">
        {sources.map((source) => (
          <li key={source.n}>
            <button
              type="button"
              onClick={() => open(source)}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-hover"
            >
              <span className="shrink-0 font-semibold text-accent-strong tabular-nums">
                {source.n}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-medium text-fg">
                  {[source.name, passagePlace(source, documents.t)].filter(Boolean).join(" · ")}
                </span>
                <span className="line-clamp-2 text-xs break-words">{source.text}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </CollapsibleBlock>
  );
}

/** Under the answer: the documents it cites, each once, with its numbers. */
export function CitedDocuments({ text }: { text: string }) {
  const { t } = useTranslation("chat");
  const { sources, open } = useSources();
  const cited = citedNumbers(text)
    .map((n) => sources.find((s) => s.n === n))
    .filter((s): s is Source => s !== undefined);
  if (!cited.length) return null;
  const documents = new Map<string, Source[]>();
  for (const source of cited)
    documents.set(source.document_id, [...(documents.get(source.document_id) ?? []), source]);
  return (
    <ul aria-label={t("sources.cited")} className="flex flex-wrap gap-2">
      {[...documents.entries()].map(([id, passages]) => {
        const Icon = passages[0].url ? Globe : FileText;
        return (
          <li key={id} className="max-w-full">
            <button
              type="button"
              onClick={() => open(passages[0])}
              className="flex max-w-full items-center gap-1.5 rounded-lg bg-surface px-2.5 py-1.5 text-xs text-fg ring-1 ring-border hover:bg-surface-hover"
            >
              <Icon size={14} aria-hidden className="shrink-0 text-fg-muted" />
              <span className="truncate">{passages[0].name}</span>
              <span className="shrink-0 text-fg-muted">
                {passages.map((p) => `[${p.n}]`).join(" ")}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
