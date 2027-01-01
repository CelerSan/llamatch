import { useTranslation } from "react-i18next";
import { passagePlace } from "../documents/passagePlace.ts";
import { useSources } from "./citations.ts";

/** The number of a passage in an answer (step 48): a click shows it in its document. */
export default function CitationButton({ n }: { n: number }) {
  const { t } = useTranslation("chat");
  const documents = useTranslation("documents");
  const { sources, open } = useSources();
  const source = sources.find((s) => s.n === n);
  if (!source) return <>[{n}]</>;
  const name = [source.name, passagePlace(source, documents.t)].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={() => open(source)}
      title={name}
      aria-label={t("sources.open", { n, name })}
      className="mx-0.5 inline-flex h-4.5 min-h-0 min-w-4.5 -translate-y-0.5 items-center justify-center rounded bg-accent-soft px-1 text-xs leading-none font-semibold text-accent-strong hover:bg-accent hover:text-accent-fg"
    >
      {n}
    </button>
  );
}
