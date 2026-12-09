import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useMemo, useState } from "react";
import { compareCells, parseTable, TableError } from "../artifacts/tableData.ts";
import { cn } from "../components/ui/cn.ts";

type Sort = { column: number; direction: "ascending" | "descending" } | null;

/** A « table » artifact (step 36): a sortable table (click a column's heading), drawn by
 * Llamatch itself from the data — text only, never HTML. */
export default function ArtifactTable({ content, title }: { content: string; title: string }) {
  const { t, i18n } = useTranslation("chat");
  const [sort, setSort] = useState<Sort>(null);
  const parsed = useMemo(() => {
    try {
      return { table: parseTable(content), failure: null };
    } catch (failure) {
      return {
        table: null,
        failure: failure instanceof TableError ? failure : new TableError("json", String(failure)),
      };
    }
  }, [content]);
  if (!parsed.table) {
    const { code, detail } = parsed.failure;
    return (
      <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
        {t("artifact.table_invalid", { reason: t(`artifact.table_errors.${code}`, { detail }) })}
      </p>
    );
  }
  const { table } = parsed;
  const rows = sort
    ? [...table.rows].sort(
        (a, b) =>
          compareCells(a[sort.column] ?? "", b[sort.column] ?? "", i18n.language) *
          (sort.direction === "ascending" ? 1 : -1),
      )
    : table.rows;
  function toggle(column: number) {
    setSort((current) =>
      current?.column === column && current.direction === "ascending"
        ? { column, direction: "descending" }
        : { column, direction: "ascending" },
    );
  }
  return (
    <div className="overflow-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr>
            {table.columns.map((name, index) => {
              const sorted = sort?.column === index ? sort.direction : undefined;
              const Icon = sorted === "ascending" ? ArrowUp : sorted === "descending" ? ArrowDown : ArrowUpDown;
              const label = name || t("artifact.table_column", { number: index + 1 });
              return (
                <th
                  key={index}
                  scope="col"
                  aria-sort={sorted ?? "none"}
                  className="border-b border-border-strong bg-surface-muted p-0 text-left font-medium"
                >
                  <button
                    type="button"
                    onClick={() => toggle(index)}
                    aria-label={t("artifact.table_sort", { column: label })}
                    className="flex w-full items-center gap-1.5 px-3 py-2 text-left hover:bg-surface-hover"
                  >
                    {label}
                    <Icon size={14} aria-hidden className={cn("shrink-0", !sorted && "text-fg-muted")} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-border last:border-b-0">
              {table.columns.map((_, c) => (
                <td key={c} className="px-3 py-2 align-top">
                  {row[c] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="px-3 py-2 text-sm text-fg-muted">{t("artifact.table_empty")}</p>}
    </div>
  );
}
