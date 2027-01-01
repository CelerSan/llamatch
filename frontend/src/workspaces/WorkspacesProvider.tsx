import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo } from "react";
import { useMatch } from "react-router";
import { listWorkspaces, WORKSPACES_KEY } from "../api/workspaces.ts";
import { loadLastWorkspace, saveLastWorkspace } from "./lastWorkspace.ts";
import { WorkspacesContext } from "./workspacesContext.ts";

/** The user's workspaces and the active one, remembered in this browser for the pages whose
 * address names none (home, account, administration). */
export default function WorkspacesProvider({ children }: { children: ReactNode }) {
  const named = useMatch("/w/:workspaceId/*")?.params.workspaceId;
  const query = useQuery({ queryKey: WORKSPACES_KEY, queryFn: listWorkspaces });
  const known = named !== undefined && query.data?.some((w) => w.id === named);

  useEffect(() => {
    if (known) saveLastWorkspace(named);
  }, [known, named]);

  const value = useMemo(() => {
    const workspaces = query.data ?? [];
    const byId = (id: string | null | undefined) => workspaces.find((w) => w.id === id);
    return {
      workspaces,
      active: byId(named) ?? byId(loadLastWorkspace()) ?? workspaces[0],
      isLoading: query.isPending,
    };
  }, [query.data, query.isPending, named]);

  return <WorkspacesContext.Provider value={value}>{children}</WorkspacesContext.Provider>;
}
