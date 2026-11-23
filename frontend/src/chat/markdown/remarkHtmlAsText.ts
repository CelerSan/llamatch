import type { Root } from "mdast";
import { visit } from "unist-util-visit";

/**
 * Raw HTML written by a model (e.g. `<script>…</script>`) is shown as plain text, never
 * interpreted: every HTML node of the Markdown tree becomes a text node with the same text.
 */
export default function remarkHtmlAsText() {
  return (tree: Root) => {
    visit(tree, "html", (node) => {
      (node as unknown as { type: string }).type = "text";
    });
  };
}
