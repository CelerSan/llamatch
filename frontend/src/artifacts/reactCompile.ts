/**
 * React artifacts (step 37): the component's JSX/TypeScript is turned into plain JavaScript by
 * Sucrase, loaded only when needed. This only *transforms text*: the code runs nowhere but in
 * the artifact's isolated frame.
 */

/** Modules a React artifact may import, given to it in the frame (see libraries.ts). */
export const REACT_MODULES = [
  "scheduler",
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "lucide-react",
] as const;

const AVAILABLE = new Set<string>(REACT_MODULES);

export type Compiled = { code: string } | { error: string };

// A component written without "export default" (a habit of some models): the last top-level
// component named App, or a single capitalised function, is shown.
const HAS_DEFAULT = /\bexport\s+default\b|\bexport\s*\{[^}]*\bas\s+default\b/;
const TOP_LEVEL = /^(?:function\s+([A-Z]\w*)\s*\(|(?:const|let|var)\s+([A-Z]\w*)\s*=)/gm;

function withDefaultExport(source: string): string {
  if (HAS_DEFAULT.test(source)) return source;
  const names = [...source.matchAll(TOP_LEVEL)].map((m) => m[1] ?? m[2]);
  const chosen = names.includes("App") ? "App" : names.length === 1 ? names[0] : null;
  return chosen ? `${source}\nexport default ${chosen};\n` : source;
}

/** The modules the compiled code asks for that the frame does not have. */
export function unknownModules(code: string): string[] {
  const asked = [...code.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].map((m) => m[2]);
  return [...new Set(asked.filter((name) => !AVAILABLE.has(name)))];
}

export async function compileReact(source: string): Promise<Compiled> {
  const { transform } = await import("sucrase");
  try {
    const result = transform(withDefaultExport(source), {
      transforms: ["jsx", "typescript", "imports"],
      jsxRuntime: "automatic",
      production: true,
      filePath: "artifact.tsx",
    });
    return { code: result.code };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: message.replace(/^Error transforming artifact\.tsx:\s*/, "").slice(0, 1000) };
  }
}
