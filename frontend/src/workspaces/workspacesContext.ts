import { createContext, useContext } from "react";
import type { Workspace } from "../api/workspaces.ts";

export type WorkspacesState = {
  /** Oldest first; empty while loading. */
  workspaces: Workspace[];
  /** The one named by the address, else the last one used in this browser, else the oldest. */
  active: Workspace | undefined;
  isLoading: boolean;
};

export const WorkspacesContext = createContext<WorkspacesState>({
  workspaces: [],
  active: undefined,
  isLoading: false,
});

export const useWorkspaces = () => useContext(WorkspacesContext);
