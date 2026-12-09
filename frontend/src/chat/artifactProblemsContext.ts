import { createContext, useContext } from "react";

/** An artifact version that still cannot be shown after the checks (step 36b). */
export interface ArtifactProblem {
  id: string;
  version: number;
  error: string;
}

/** The problems of an answer (metadata "artifact_problems"), by "id:version". */
export const ArtifactProblemsContext = createContext<ReadonlyMap<string, string>>(new Map());

export function problemsOf(metadata: Record<string, unknown>): ReadonlyMap<string, string> {
  const list = Array.isArray(metadata.artifact_problems) ? (metadata.artifact_problems as ArtifactProblem[]) : [];
  return new Map(list.map((p) => [`${p.id}:${p.version}`, String(p.error)]));
}

export function useArtifactProblem(id: string, version: number | undefined) {
  return useContext(ArtifactProblemsContext).get(`${id}:${version}`) ?? null;
}
