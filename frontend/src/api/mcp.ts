import { apiRequest } from "./client.ts";

/** "auto": Llamatch finds the transport; otherwise it is forced. */
export type McpTransport = "auto" | "streamable_http" | "sse";

export interface McpToolInfo {
  /** As the server names it. */
  name: string;
  /** As the model sees it: mcp_<server>_<tool>. */
  model_name: string;
  description: string;
  enabled: boolean;
}

export interface McpServer {
  id: number;
  name: string;
  /** "stdio": a local server (command), kept but not supported. */
  kind: "http" | "stdio";
  transport: McpTransport;
  url: string | null;
  command: string | null;
  args: string[];
  /** Names only: the values are never sent back. */
  header_names: string[];
  env_names: string[];
  enabled: boolean;
  detected_transport: "streamable_http" | "sse" | null;
  detected_path: string | null;
  tools: McpToolInfo[];
  errors: { at: string; message: string }[];
  tools_updated_at: string | null;
}

export interface McpServerInput {
  name: string;
  transport: McpTransport;
  url: string;
  /** Omitted: keep the saved headers; {}: remove them. */
  headers?: Record<string, string>;
  enabled?: boolean;
}

export const MCP_KEY = ["admin", "mcp"];
export const MCP_AVAILABLE_KEY = ["mcp", "available"];

export const listMcpServers = () => apiRequest<McpServer[]>("/admin/mcp");

export const createMcpServer = (input: McpServerInput) =>
  apiRequest<McpServer>("/admin/mcp", { method: "POST", json: input });

export const updateMcpServer = (id: number, input: McpServerInput) =>
  apiRequest<McpServer>(`/admin/mcp/${id}`, { method: "PUT", json: input });

export const deleteMcpServer = (id: number) =>
  apiRequest<void>(`/admin/mcp/${id}`, { method: "DELETE" });

export const testMcpServer = (id: number) =>
  apiRequest<{ ok: boolean; message: string; server: McpServer }>(`/admin/mcp/${id}/test`, {
    method: "POST",
  });

export const switchMcpTool = (id: number, name: string, enabled: boolean) =>
  apiRequest<McpServer>(`/admin/mcp/${id}/tools/${encodeURIComponent(name)}`, {
    method: "PUT",
    json: { enabled },
  });

export const importMcpServers = (config: string) =>
  apiRequest<{ created: string[]; skipped: string[]; stdio: string[] }>("/admin/mcp/import", {
    method: "POST",
    json: { config },
  });

/** Whether MCP tools can be offered (shows the « Outils MCP » switch). */
export const getMcpAvailable = () => apiRequest<{ available: boolean }>("/mcp/available");

export const TRANSPORT_LABELS: Record<string, string> = {
  auto: "Automatique",
  streamable_http: "Streamable HTTP",
  sse: "SSE",
};
