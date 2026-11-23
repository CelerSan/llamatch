/** Plain text of a HAST node (the code of a block, without its colouring). */
type HastLike = { type: string; value?: string; children?: HastLike[] };

export function codeText(node: HastLike | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(codeText).join("");
}

/** "hljs language-python" → "python". */
export function languageOf(className: string | undefined): string | null {
  const match = /(?:^|\s)language-([\w+#.-]+)/.exec(className ?? "");
  return match ? match[1] : null;
}
