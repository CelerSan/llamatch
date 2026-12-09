import { apiRequest } from "../api/client.ts";
import { readArtifact } from "../api/artifacts.ts";

/**
 * Mermaid diagrams are checked by the browser (step 36b): the server has no Mermaid parser.
 * Mermaid is loaded only for this, the first time it is needed, and only *parses* the text
 * (nothing is drawn in the page: drawings stay in the isolated frame).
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

/** Checks an artifact version the answer being written waits for, and sends the result. */
export async function checkArtifact(messageId: number, artifactId: string, version: number) {
  const error = await readArtifact(artifactId, version).then(
    (artifact) => mermaidError(artifact.content),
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
