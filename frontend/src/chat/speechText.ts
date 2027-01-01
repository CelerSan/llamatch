/** Turns an answer (Markdown) into plain sentences to read aloud: no code, no formulas,
 * no Markdown marks, no addresses; then cuts it into parts sent one by one to the speech
 * server, so reading starts quickly. */

export function cleanForSpeech(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, "\n");
  text = text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm, "\n") // code blocks
    .replace(/\$\$[\s\S]*?\$\$/g, " ") // display formulas
    .replace(/\\\[[\s\S]*?\\\]/g, " ")
    .replace(/\\\([\s\S]*?\\\)/g, " ") // inline formulas
    .replace(/(^|[^\\$])\$(?!\s)[^$\n]+?\$(?!\d)/g, "$1 ")
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ") // HTML tags
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links: keep their text
    .replace(/https?:\/\/\S+/g, "") // bare addresses
    .replace(/[ \t]?\[\d+(?:\s*,\s*\d+)*\]/g, "") // numbers of the sources (step 48)
    .replace(/`([^`\n]+)`/g, "$1"); // inline code: keep the word
  const lines = text.split("\n").map((line) => {
    let l = line.trim();
    if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l)) return ""; // table separator
    if (/^([-*_]\s*){3,}$/.test(l)) return ""; // horizontal rule
    l = l
      .replace(/^#{1,6}\s+/, "") // headings
      .replace(/^(>\s*)+/, "") // quotes
      .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, ""); // list items, task boxes
    if (l.includes("|")) l = l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).join(", ");
    l = l
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
      .replace(/~~(.+?)~~/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    // A line without final punctuation (title, list item) still gets a pause.
    return l && !/[.!?…:;,]$/.test(l) ? `${l}.` : l;
  });
  return lines.filter(Boolean).join("\n");
}

/** Cuts `text` into parts of at most `max` characters, at sentence ends when possible.
 * The first part is kept short so the voice starts quickly. */
export function splitForSpeech(text: string, max = 600, firstMax = 200): string[] {
  const sentences = text
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((sentence) => cutLong(sentence, max));
  const parts: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const limit = parts.length === 0 ? firstMax : max;
    if (current && current.length + 1 + sentence.length > limit) {
      parts.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function cutLong(sentence: string, max: number): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let at = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    if (at < max / 2) at = window.lastIndexOf(" ");
    if (at <= 0) at = max - 1;
    pieces.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}
