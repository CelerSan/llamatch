import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { getDocumentText } from "../api/documents.ts";
import Dialog from "../components/ui/Dialog.tsx";
import Spinner from "../components/ui/Spinner.tsx";

/** The text read in a document, as the model will see it; `passage` is highlighted and shown. */
export default function DocumentPreview({
  document,
  passage,
  onClose,
}: {
  document: { id: string; name: string; updated_at?: string };
  passage?: { start: number; text: string };
  onClose: () => void;
}) {
  const { t } = useTranslation("documents");
  const text = useQuery({
    queryKey: ["document-text", document.id, document.updated_at, passage?.start],
    queryFn: () => getDocumentText(document.id, passage?.start),
  });
  const mark = useRef<HTMLElement>(null);
  const parts = text.data && split(text.data.text, text.data.start, passage);
  useEffect(() => {
    if (parts?.found) mark.current?.scrollIntoView?.({ block: "center" });
  }, [parts?.found]);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={<span className="break-words">{document.name}</span>}
      className="max-w-3xl"
    >
      {text.isPending && (
        <div className="flex justify-center py-8">
          <Spinner size={28} />
        </div>
      )}
      {text.isError && (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-danger">
            {text.error.message}
          </p>
          {passage && (
            <blockquote className="rounded-lg bg-surface-muted p-4 text-sm break-words whitespace-pre-wrap">
              {passage.text}
            </blockquote>
          )}
        </div>
      )}
      {text.data && (
        <>
          {text.data.truncated && (
            <p className="mb-2 text-sm text-fg-muted">{t("truncated")}</p>
          )}
          {passage && !parts?.found && (
            <p className="mb-2 text-sm text-fg-muted">{t("search.moved")}</p>
          )}
          <pre
            // Reachable with the keyboard, to scroll it.
            tabIndex={0}
            className="max-h-[65dvh] overflow-auto rounded-lg bg-surface-muted p-4 font-sans text-sm break-words whitespace-pre-wrap"
          >
            {parts?.before}
            {parts?.found && (
              <mark ref={mark} className="rounded-sm bg-accent-soft text-fg">
                {parts.found}
              </mark>
            )}
            {parts?.after}
          </pre>
        </>
      )}
    </Dialog>
  );
}

/** `start` counts characters as the server does: an emoji is one, but two in a JS string. */
function split(text: string, offset: number, passage?: { start: number; text: string }) {
  if (!passage) return { before: text, found: "", after: "" };
  const from = Array.from(text)
    .slice(0, passage.start - offset)
    .join("").length;
  const found = text.startsWith(passage.text, from) ? passage.text : "";
  return { before: text.slice(0, from), found, after: text.slice(from + found.length) };
}
