import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { xml } from "@codemirror/lang-xml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { ArtifactType } from "../api/artifacts.ts";

/** The language of each type, for colours and indentation. */
const LANGUAGES: Partial<Record<ArtifactType, () => Extension>> = {
  html: () => html(),
  svg: () => xml(),
  react: () => javascript({ jsx: true, typescript: true }),
  chartjs: () => json(),
  vegalite: () => json(),
  markdown: () => markdown(),
};

// Llamatch's colours (light and dark themes): those of the chat's code blocks.
const THEME = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--color-surface)", color: "var(--color-fg)", fontSize: "13px" },
  "&.cm-focused": { outline: "2px solid var(--color-accent)", outlineOffset: "-2px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--color-fg)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--color-fg)" },
  ".cm-gutters": { backgroundColor: "var(--color-surface-muted)", color: "var(--color-fg-muted)", border: "none" },
  ".cm-activeLine": { backgroundColor: "var(--color-surface-hover)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--color-surface-hover)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--color-accent-soft)",
  },
  ".cm-matchingBracket": { backgroundColor: "var(--color-accent-soft)", outline: "none" },
});

const COLOURS = HighlightStyle.define([
  { tag: [tags.keyword, tags.literal, tags.bool, tags.null], color: "var(--ll-code-keyword)" },
  { tag: [tags.string, tags.regexp, tags.special(tags.string)], color: "var(--ll-code-string)" },
  { tag: [tags.number, tags.atom], color: "var(--ll-code-number)" },
  { tag: [tags.comment, tags.meta], color: "var(--ll-code-comment)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.heading], color: "var(--ll-code-function)" },
  { tag: [tags.typeName, tags.className], color: "var(--ll-code-type)" },
  { tag: [tags.tagName, tags.attributeName, tags.propertyName], color: "var(--ll-code-attr)" },
  { tag: tags.invalid, color: "var(--color-danger)" },
]);

/**
 * An artifact's code, editable (step 38): CodeMirror 6 with the type's language. The text
 * given is the starting one; the parent gives a new `key` to start again from another one.
 */
export default function ArtifactEditor({
  type,
  value,
  label,
  onChange,
}: {
  type: ArtifactType;
  value: string;
  label: string;
  onChange: (text: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  }, [onChange]);
  const start = useRef({ type, value, label });

  useEffect(() => {
    const { type: kind, value: text, label: name } = start.current;
    const language = LANGUAGES[kind];
    const view = new EditorView({
      parent: host.current ?? undefined,
      state: EditorState.create({
        doc: text,
        extensions: [
          basicSetup,
          ...(language ? [language()] : []),
          syntaxHighlighting(COLOURS),
          EditorView.lineWrapping,
          THEME,
          EditorView.contentAttributes.of({ "aria-label": name }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) changed.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    return () => view.destroy();
  }, []);

  return <div ref={host} className="h-full min-h-64 overflow-hidden rounded-lg border border-border" />;
}
