import type { ArtifactType } from "../api/artifacts.ts";

/** The artifact the model is writing (step 34), kept in the live answer's metadata between
 * artifact_start and artifact_end. */
export interface WritingArtifact {
  id: string;
  title: string;
  artifact_type: ArtifactType | null;
  update: boolean;
  /** Characters received so far. */
  chars: number;
}

export const WRITING_KEY = "writing_artifact";

export function writingArtifact(metadata: Record<string, unknown>): WritingArtifact | null {
  const value = metadata[WRITING_KEY];
  return value && typeof value === "object" ? (value as WritingArtifact) : null;
}
