import { createContext, useContext } from "react";
import type { ArtifactSummary } from "../api/artifacts.ts";

/** The artifacts of the conversation shown, by id (step 34): gives the cards their title. */
export const ArtifactsContext = createContext<ReadonlyMap<string, ArtifactSummary>>(new Map());

export function useArtifacts() {
  return useContext(ArtifactsContext);
}
