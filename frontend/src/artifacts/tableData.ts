/**
 * Data of a « table » artifact (step 36), read from what the model wrote: JSON (a list of
 * objects, a list of rows whose first is the header, or {columns, rows}), CSV / TSV, or a
 * Markdown table. Always plain text: nothing is interpreted.
 */
export interface TableData {
  columns: string[];
  rows: string[][];
}

/** Why a table cannot be read: a key of chat.json (artifact.table_errors.*), and the JSON
 * parser's own message for invalid JSON. */
export class TableError extends Error {
  constructor(
    readonly code: "empty" | "json" | "json_shape",
    readonly detail = "",
  ) {
    super(code);
  }
}

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function fromJson(data: unknown): TableData {
  if (Array.isArray(data)) {
    if (data.length === 0) return { columns: [], rows: [] };
    if (data.every((row) => Array.isArray(row))) {
      const [header, ...rows] = data as unknown[][];
      return { columns: header.map(text), rows: rows.map((row) => row.map(text)) };
    }
    if (data.every((row) => row && typeof row === "object")) {
      const columns: string[] = [];
      for (const row of data as Record<string, unknown>[])
        for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
      return { columns, rows: (data as Record<string, unknown>[]).map((row) => columns.map((c) => text(row[c]))) };
    }
  }
  if (data && typeof data === "object" && "columns" in data && "rows" in data) {
    const { columns, rows } = data as { columns: unknown; rows: unknown };
    if (Array.isArray(columns) && Array.isArray(rows) && rows.every((row) => Array.isArray(row)))
      return { columns: columns.map(text), rows: (rows as unknown[][]).map((row) => row.map(text)) };
  }
  throw new TableError("json_shape");
}

/** One line of CSV: separators inside "quotes" belong to the value ("" is a quote). */
function splitDelimited(content: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (quoted) {
      if (c === '"' && content[i + 1] === '"') {
        value += '"';
        i++;
      } else if (c === '"') quoted = false;
      else value += c;
    } else if (c === '"' && value === "") quoted = true;
    else if (c === separator) {
      row.push(value);
      value = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && content[i + 1] === "\n") i++;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else value += c;
  }
  if (value !== "" || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

function fromMarkdown(content: string): TableData {
  const lines = content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"));
  const cells = (line: string) => line.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
  const rows = lines.filter((line) => !/^\|?\s*:?-{2,}/.test(line)).map(cells);
  const [columns = [], ...body] = rows;
  return { columns, rows: body };
}

export function parseTable(content: string): TableData {
  const trimmed = content.trim();
  if (!trimmed) throw new TableError("empty");
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch (error) {
      throw new TableError("json", (error as Error).message);
    }
    return fromJson(data);
  }
  if (trimmed.startsWith("|")) return fromMarkdown(trimmed);
  const first = trimmed.split("\n", 1)[0];
  const separator = first.includes("\t")
    ? "\t"
    : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0)
      ? ";"
      : ",";
  const [columns = [], ...rows] = splitDelimited(trimmed, separator);
  return { columns, rows };
}

/** Numbers as numbers (1 234,5 or 1234.5), the rest as text, in the user's language order. */
export function compareCells(a: string, b: string, lang = "fr"): number {
  const number = (value: string) => {
    const cleaned = value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
    return /^-?\d+(\.\d+)?%?$/.test(cleaned) ? Number.parseFloat(cleaned) : null;
  };
  const x = number(a);
  const y = number(b);
  if (x !== null && y !== null) return x - y;
  return a.localeCompare(b, lang, { numeric: true, sensitivity: "base" });
}
