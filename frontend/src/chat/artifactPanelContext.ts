import { createContext, useContext } from "react";

/** The artifact shown in the side panel (step 35): which one, at which version (null:
 * the latest). */
export interface ArtifactPanelState {
  id: string;
  version: number | null;
}

export interface ArtifactPanelControl {
  shown: ArtifactPanelState | null;
  open: (id: string, version: number | null) => void;
  /** « Demander une modification » (step 38): the message input gets "@id". */
  ask?: (id: string) => void;
}

/** null: no panel on this page (the cards are then not clickable). */
export const ArtifactPanelContext = createContext<ArtifactPanelControl | null>(null);

export function useArtifactPanel() {
  return useContext(ArtifactPanelContext);
}
