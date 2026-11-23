/**
 * Brings the formula notations used by models to the one remark-math reads:
 *   \( … \)  and  $…$  (inline)   →  $$…$$ on the same line (inline formula)
 *   \[ … \]                      →  a $$ … $$ block on its own lines
 *   $$ … $$                      →  unchanged
 * A single "$" is a formula delimiter only in the Pandoc way: "$" followed by a non-space,
 * closing "$" preceded by a non-space and not followed by a digit. So amounts ("5 $ et
 * 10 $", "$5 and $10") stay text. Code (fenced blocks and `inline code`) is left untouched.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Calls `transform` on the text outside code, keeps the code as it is. */
function outsideCode(markdown: string, transform: (text: string) => string): string {
  const out: string[] = [];
  let prose: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (prose.length) out.push(transformInline(prose.join("\n"), transform));
    prose = [];
  };
  for (const line of markdown.split("\n")) {
    const match = FENCE.exec(line);
    if (fence === null && match) {
      flush();
      fence = match[1];
      out.push(line);
    } else if (fence !== null) {
      out.push(line);
      const closes =
        match !== null &&
        match[1][0] === fence[0] &&
        match[1].length >= fence.length &&
        line.trim() === match[1];
      if (closes) fence = null;
    } else {
      prose.push(line);
    }
  }
  flush();
  return out.join("\n");
}

/** Same, for `inline code` spans inside a piece of prose. */
function transformInline(text: string, transform: (text: string) => string): string {
  const parts = text.split(/(`+[^`]*?`+)/);
  return parts.map((part, i) => (i % 2 === 1 ? part : transform(part))).join("");
}

function inline(formula: string) {
  return `$$${formula.trim()}$$`;
}

function block(formula: string) {
  return `\n\n$$\n${formula.trim()}\n$$\n\n`;
}

const DISPLAY_BRACKETS = /\\\[([\s\S]+?)\\\]/g;
const INLINE_PARENS = /\\\(([\s\S]+?)\\\)/g;
// Existing $$…$$ (kept), or a Pandoc-style single-dollar formula (converted).
const DOLLARS =
  /\$\$[\s\S]+?\$\$|(?<![\\$\w])\$(?=[^\s$])((?:[^$\n\\]|\\.)+?)(?<=[^\s\\])\$(?![\d$])/g;

function convert(text: string): string {
  return text
    .replace(DISPLAY_BRACKETS, (_match, formula: string) => block(formula))
    .replace(INLINE_PARENS, (_match, formula: string) => inline(formula))
    .replace(DOLLARS, (match, formula: string | undefined) =>
      formula === undefined ? match : inline(formula),
    );
}

export function normalizeMath(markdown: string): string {
  if (!/[$\\]/.test(markdown)) return markdown;
  return outsideCode(markdown, convert);
}
