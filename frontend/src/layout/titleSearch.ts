import type { TextPart } from "../api/search.ts";

/** Without case nor accents. */
function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function searchWords(query: string) {
  return normalize(query).split(/\s+/).filter(Boolean);
}

/** Does it contain every word (even inside another one)? */
export function matches(title: string, words: string[]) {
  const text = normalize(title);
  return words.every((word) => text.includes(word));
}

/** The title cut where the words begin and end, to highlight them. */
export function markWords(title: string, words: string[]): TextPart[] {
  const letters = [...title];
  // Each letter may become none or several once normalized: remember where each one comes from.
  let text = "";
  const from: number[] = [];
  letters.forEach((letter, index) => {
    const plain = normalize(letter);
    text += plain;
    for (let i = 0; i < plain.length; i++) from.push(index);
  });
  const marked = new Set<number>();
  for (const word of words)
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length))
      for (let i = at; i < at + word.length; i++) marked.add(from[i]);
  const parts: TextPart[] = [];
  letters.forEach((letter, index) => {
    const match = marked.has(index);
    const last = parts.at(-1);
    if (last?.match === match) last.text += letter;
    else parts.push({ text: letter, match });
  });
  return parts;
}
