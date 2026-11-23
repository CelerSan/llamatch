import { useQuery } from "@tanstack/react-query";
import { getMcpAvailable, MCP_AVAILABLE_KEY } from "../api/mcp.ts";

/** Whether an administrator set up MCP servers with tools (else the switch is hidden). */
export function useMcpAvailable() {
  const query = useQuery({
    queryKey: MCP_AVAILABLE_KEY,
    queryFn: getMcpAvailable,
    staleTime: 60_000,
  });
  return query.data?.available ?? false;
}
