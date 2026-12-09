/**
 * Differences between two versions of an artifact, line by line (step 38): the longest common
 * subsequence of their lines, after the lines both share at the start and at the end.
 */

export type DiffLine = {
  kind: "same" | "added" | "removed";
  text: string;
  /** Line number in the older version (null for an added line). */
  before: number | null;
  /** Line number in the newer version (null for a removed line). */
  after: number | null;
};

/** Above this many cells, the middle is shown as all removed then all added (too long to
 * compare closely, and still correct). */
const MAX_CELLS = 4_000_000;

export function lineDiff(older: string, newer: string): DiffLine[] {
  const a = older.split("\n");
  const b = newer.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) out.push({ kind: "same", text: a[i], before: i + 1, after: i + 1 });
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  if (n * m > MAX_CELLS) {
    midA.forEach((text, i) => out.push({ kind: "removed", text, before: start + i + 1, after: null }));
    midB.forEach((text, j) => out.push({ kind: "added", text, before: null, after: start + j + 1 }));
  } else {
    // lengths[i][j]: longest common subsequence of midA[i..] and midB[j..].
    const lengths = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lengths[i][j] =
          midA[i] === midB[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        out.push({ kind: "same", text: midA[i], before: start + i + 1, after: start + j + 1 });
        i++;
        j++;
      } else if (j < m && (i === n || lengths[i][j + 1] >= lengths[i + 1][j])) {
        out.push({ kind: "added", text: midB[j], before: null, after: start + j + 1 });
        j++;
      } else {
        out.push({ kind: "removed", text: midA[i], before: start + i + 1, after: null });
        i++;
      }
    }
  }
  for (let k = 0; k < a.length - endA; k++)
    out.push({ kind: "same", text: a[endA + k], before: endA + k + 1, after: endB + k + 1 });
  return out;
}

export type DiffBlock = { kind: "lines"; lines: DiffLine[] } | { kind: "hidden"; count: number };

/** The changed lines with `context` unchanged lines around them; longer unchanged runs are
 * folded. */
export function foldUnchanged(lines: DiffLine[], context = 3): DiffBlock[] {
  const keep = lines.map(() => false);
  lines.forEach((line, i) => {
    if (line.kind === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const blocks: DiffBlock[] = [];
  lines.forEach((line, i) => {
    const last = blocks[blocks.length - 1];
    if (keep[i]) {
      if (last?.kind === "lines") last.lines.push(line);
      else blocks.push({ kind: "lines", lines: [line] });
    } else if (last?.kind === "hidden") last.count++;
    else blocks.push({ kind: "hidden", count: 1 });
  });
  return blocks;
}
