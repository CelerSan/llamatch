import i18n from "../i18n/index.ts";
import { apiRequest } from "../api/client.ts";
import { readArtifact } from "../api/artifacts.ts";
import { compileReact, unknownModules } from "./reactCompile.ts";

/**
 * Artifacts the server cannot check are checked by the browser (step 36b), which sends the
 * result back: Mermaid diagrams (Mermaid's own parser) and React components (step 37: they
 * are compiled, and their imports compared with what the frame offers). Nothing is drawn or
 * run in the page: that happens only in the isolated frame.
 */
export async function mermaidError(source: string): Promise<string | null> {
  let mermaid: typeof import("mermaid").default;
  try {
    mermaid = (await import("mermaid")).default;
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
  } catch {
    return null; // cannot check here: nothing is reported
  }
  try {
    await mermaid.parse(source);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.trim().slice(0, 1000) || "Mermaid";
  }
}

export async function reactError(source: string): Promise<string | null> {
  const compiled = await compileReact(source);
  if ("error" in compiled) return compiled.error;
  const missing = unknownModules(compiled.code);
  return missing.length
    ? i18n.t("chat:artifact.unknown_module", { module: missing.join(", ") })
    : null;
}

const CHECKS: Record<string, (source: string) => Promise<string | null>> = {
  mermaid: mermaidError,
  react: reactError,
};

/** Checks an artifact version the answer being written waits for, and sends the result. */
export async function checkArtifact(messageId: number, artifactId: string, version: number) {
  const error = await readArtifact(artifactId, version).then(
    (artifact) => CHECKS[artifact.type]?.(artifact.content) ?? null,
    () => null,
  );
  try {
    await apiRequest<void>(`/messages/${messageId}/artifact-checks`, {
      method: "POST",
      json: { artifact_id: artifactId, version, error },
    });
  } catch {
    // The answer stops waiting by itself.
  }
}
