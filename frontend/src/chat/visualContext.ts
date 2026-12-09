import { createContext, useContext } from "react";

/** What the visuals of a conversation can do (step 36a). */
export interface VisualControl {
  conversationId: string;
  /** Sends a question from a visual (sendPrompt) as if the user wrote it. */
  prompt: (text: string) => void;
}

/** null: no conversation here (visuals are then drawn, but send nothing). */
export const VisualContext = createContext<VisualControl | null>(null);

export function useVisualControl() {
  return useContext(VisualContext);
}
