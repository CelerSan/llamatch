/**
 * Step 33e: no text shown to people is written in the code; it comes from the language files
 * (locales/<code>/*.json) through t(). The TypeScript compiler reads every source file and
 * flags:
 * - text between JSX tags (<p>Bonjour</p>);
 * - a plain string given to an attribute people read (label, title, placeholder, aria-label…);
 * - a plain string given to such a property of an object ({ label: "Renommer" });
 * - any string holding French letters or punctuation (é, à, «, …).
 * Code values (class names, identifiers, addresses, MIME types…) are not concerned.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "src");
// The /design page is a development showcase of the components (never in production for
// users): it stays in French.
const SKIPPED_FILES = new Set(["pages/DesignPage.tsx"]);
const READ_ATTRIBUTES = new Set([
  "label",
  "title",
  "placeholder",
  "aria-label",
  "alt",
  "description",
  "content",
  "hint",
  "emptyLabel",
  "uploadingLabel",
  "passwordLabel",
  "confirmationLabel",
  "legend",
]);
// Words that are the same in every language: names of products and protocols, symbols.
const ALLOWED = new Set([
  "Llamatch", "Ctrl K", "Ctrl", "+", "/", "·", "—", "→", "×", "…", "%", "(", ")", "Markdown", "JSON",
  "llama.cpp (llama-server)", "Ollama", "LM Studio", "vLLM", "OpenAI", "Anthropic (Claude)",
  "Google Gemini", "Mistral", "OpenRouter", "Groq", "Streamable HTTP", "SSE", "Authorization",
]);
const FRENCH = /[àâäçéèêëîïôöùûüÿœæÀÂÇÉÈÊËÎÏÔÙÛŒ«»…’]/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

function isTranslationCall(node: ts.Node): boolean {
  for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
    if (ts.isCallExpression(current)) {
      const callee = current.expression.getText();
      return /(^|\.)t$/.test(callee) || callee === "useTranslation";
    }
    if (ts.isJsxAttribute(current) || ts.isBlock(current) || ts.isSourceFile(current)) return false;
  }
  return false;
}

export function findHardCodedTexts(path: string, source = readFileSync(path, "utf-8")): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, text: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart());
    found.push(`${relative(ROOT, path)}:${line + 1}: ${text.trim().slice(0, 80)}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isJsxText(node)) {
      const text = node.getText().trim();
      if (/\p{L}/u.test(text) && !ALLOWED.has(text)) report(node, text);
    } else if (ts.isJsxAttribute(node) && READ_ATTRIBUTES.has(node.name.getText())) {
      const value = node.initializer;
      // An address given as an example (placeholder="http://localhost:8080/v1") is the same everywhere.
      const address = value && ts.isStringLiteral(value) && /^https?:\/\/\S+$/.test(value.text);
      if (value && ts.isStringLiteral(value) && /\p{L}/u.test(value.text) && !ALLOWED.has(value.text) && !address) {
        report(node, `${node.name.getText()}="${value.text}"`);
      }
      // {`Retirer ${name}`}: words written around the variables.
      const expression = value && ts.isJsxExpression(value) ? value.expression : undefined;
      if (expression && ts.isTemplateExpression(expression)) {
        const words = [expression.head.text, ...expression.templateSpans.map((span) => span.literal.text)];
        if (words.some((part) => /\p{L}{2,}/u.test(part))) report(node, `${node.name.getText()}={\`${words.join("…")}\`}`);
      }
    } else if (
      ts.isPropertyAssignment(node) &&
      READ_ATTRIBUTES.has(node.name.getText().replace(/["']/g, "")) &&
      ts.isStringLiteral(node.initializer) &&
      /^\p{Lu}|\p{L} \p{L}/u.test(node.initializer.text) &&
      !ALLOWED.has(node.initializer.text)
    ) {
      report(node, `${node.name.getText()}: "${node.initializer.text}"`);
    } else if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) &&
      FRENCH.test(node.text) &&
      /\p{L}/u.test(node.text) &&
      !isTranslationCall(node)
    ) {
      report(node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("texts shown to people (step 33e)", () => {
  it("come from the language files, never from the code", () => {
    const found = files(ROOT)
      .filter((path) => !SKIPPED_FILES.has(relative(ROOT, path)))
      .flatMap((path) => findHardCodedTexts(path));
    expect(found).toEqual([]);
  });

  it("the check sees text between tags, in read attributes and French strings", () => {
    const sample = [
      'const a = <p>Bonjour</p>;',
      'const b = <button aria-label="Fermer" className="x" />;',
      'const c = "déjà";',
      'const d = <p>{t("ok")}</p>;',
      'const e = <i className="text-sm" />;',
      'const f = t("x", { defaultValue: "déjà" });',
      'const g = { label: "Renommer", type: "openai_compatible" };',
      'const h = <b title={`Ouvrir ${name}`} className={`a ${b}`} />;',
    ].join("\n");
    const found = findHardCodedTexts(join(ROOT, "sample.tsx"), sample).map((line) => line.slice(line.indexOf(": ") + 2));
    expect(found).toEqual(["Bonjour", 'aria-label="Fermer"', "déjà", 'label: "Renommer"', "title={`Ouvrir …`}"]);
  });
});
