import { apiRequest } from "./client.ts";

/** Kinds of artifacts (step 33); how each is shown comes with steps 35 to 37. */
export type ArtifactType =
  | "html"
  | "svg"
  | "mermaid"
  | "chartjs"
  | "vegalite"
  | "react"
  | "table"
  | "markdown"
  | "code";

export interface ArtifactSummary {
  /** Short readable id ("art_a1b2c3"). */
  id: string;
  conversation_id: string;
  type: ArtifactType;
  title: string;
  latest_version: number;
  /** Versions the model stopped writing before their end (step 34). */
  incomplete_versions?: number[];
  created_at: string;
  updated_at: string;
}

export const artifactKeys = {
  list: (conversationId: string) => ["conversations", conversationId, "artifacts"] as const,
};

/** A new artifact written by the user (version 1); step 36a: a visual kept as an artifact. */
export const createArtifact = (
  conversationId: string,
  body: { type: ArtifactType; title: string; content: string },
) =>
  apiRequest<ArtifactDetail>(`/conversations/${conversationId}/artifacts`, { method: "POST", json: body });

/** The conversation's artifacts, oldest first. */
export const listArtifacts = (conversationId: string) =>
  apiRequest<ArtifactSummary[]>(`/conversations/${conversationId}/artifacts`);

/** A reference to an artifact version in an answer (step 34): "[[artifact:art_x:v2]]". */
export const ARTIFACT_REFERENCE = /\[\[artifact:(art_[a-z0-9]{1,12}):v(\d{1,6})\]\]/g;

export type AnswerPart =
  | { kind: "text"; text: string }
  | { kind: "artifact"; id: string; version: number };

/** An answer cut into its text and its artifact references, in order. */
export function splitReferences(content: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let last = 0;
  for (const match of content.matchAll(ARTIFACT_REFERENCE)) {
    const start = match.index ?? 0;
    if (start > last) parts.push({ kind: "text", text: content.slice(last, start) });
    parts.push({ kind: "artifact", id: match[1], version: Number(match[2]) });
    last = start + match[0].length;
  }
  if (last < content.length) parts.push({ kind: "text", text: content.slice(last) });
  return parts;
}

/** The answer without its artifact references (for reading aloud and copying). */
export function withoutReferences(content: string, titleOf: (id: string) => string | undefined) {
  return content.replace(ARTIFACT_REFERENCE, (_whole, id: string) => {
    const title = titleOf(id);
    return title ? `« ${title} »` : "";
  });
}

/** One version of an artifact, with its content (step 35). */
export interface ArtifactDetail extends ArtifactSummary {
  version: number;
  /** Untrusted data: shown only in a sandboxed frame or as text. */
  content: string;
  author: "llm" | "user";
  message_id: number | null;
  incomplete?: boolean;
  version_created_at: string;
}

export interface ArtifactVersionSummary {
  number: number;
  author: "llm" | "user";
  message_id: number | null;
  incomplete?: boolean;
  /** Characters. */
  size: number;
  created_at: string;
}

export const artifactDetailKeys = {
  version: (id: string, version: number | null) => ["artifacts", id, "version", version] as const,
  versions: (id: string) => ["artifacts", id, "versions"] as const,
};

/** Version `version` of an artifact, or its latest one (null). */
export const readArtifact = (id: string, version: number | null = null) =>
  apiRequest<ArtifactDetail>(`/artifacts/${id}${version ? `?version=${version}` : ""}`);

/** A new version written by the user (step 38: « Enregistrer » in the panel). */
export const createVersion = (id: string, content: string) =>
  apiRequest<ArtifactDetail>(`/artifacts/${id}/versions`, { method: "POST", json: { content } });

/** Its history, oldest first, without the contents. */
export const listVersions = (id: string) =>
  apiRequest<ArtifactVersionSummary[]>(`/artifacts/${id}/versions`);
