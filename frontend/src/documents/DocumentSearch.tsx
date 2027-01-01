import { useMutation } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { type FoundPassage, searchDocuments } from "../api/documents.ts";
import Badge from "../components/ui/Badge.tsx";
import Button from "../components/ui/Button.tsx";
import { fieldClass } from "../components/ui/fieldStyles.ts";
import { cn } from "../components/ui/cn.ts";
import { formatNumber } from "../i18n/format.ts";
import { passagePlace } from "./passagePlace.ts";

/** « Rechercher dans les documents » (step 46): the passages the model would be given. */
export default function DocumentSearch({
  workspaceId,
  onOpen,
}: {
  workspaceId: string;
  onOpen: (passage: FoundPassage) => void;
}) {
  const { t } = useTranslation("documents");
  const [question, setQuestion] = useState("");
  const search = useMutation({
    mutationFn: (asked: string) => searchDocuments(workspaceId, asked),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (question.trim()) search.mutate(question.trim());
  }

  return (
    <section aria-label={t("search.title")} className="space-y-3">
      <form role="search" onSubmit={onSubmit} className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted"
          />
          <input
            type="search"
            aria-label={t("search.title")}
            placeholder={t("search.placeholder")}
            value={question}
            maxLength={4000}
            onChange={(event) => {
              setQuestion(event.target.value);
              if (!event.target.value) search.reset();
            }}
            className={cn(fieldClass, "h-10 pl-9")}
          />
        </div>
        <Button
          type="submit"
          variant="secondary"
          loading={search.isPending}
          disabled={!question.trim()}
        >
          {t("search.button")}
        </Button>
      </form>
      {search.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {search.error.message}
        </p>
      )}
      {search.data && (
        <div role="status" className="text-sm text-fg-muted">
          {search.data.length
            ? t("search.found", { count: search.data.length })
            : t("search.nothing")}
        </div>
      )}
      {!!search.data?.length && (
        <ol aria-label={t("search.results")} className="space-y-2">
          {search.data.map((passage) => (
            <li key={`${passage.document_id}-${passage.start}`}>
              <button
                type="button"
                onClick={() => onOpen(passage)}
                className="block w-full rounded-xl bg-surface p-4 text-left ring-1 ring-border hover:bg-surface-hover"
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{passage.name}</span>
                    <span className="block truncate text-xs text-fg-muted">
                      {passagePlace(passage, t)}
                    </span>
                  </span>
                  <Badge>
                    {t("search.score", {
                      score: formatNumber(passage.score, {
                        style: "percent",
                        maximumFractionDigits: 0,
                      }),
                    })}
                  </Badge>
                </span>
                <span className="mt-2 line-clamp-4 text-sm break-words whitespace-pre-line text-fg-muted">
                  {passage.text}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
