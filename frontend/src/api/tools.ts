import { apiRequest } from "./client.ts";

/** How a tool runs (step 32b): without asking, after the user's approval (default), never. */
export type ToolMode = "auto" | "confirm" | "forbidden";

export interface ToolInfo {
  name: string;
  /** What the model reads to know when to use it. */
  description: string;
  /** "browser", "demo", "mcp". */
  category: string;
  /** Heading of its group in the lists: "Navigateur", "MCP · <serveur>"… */
  group: string;
  /** Short name for people (an MCP tool without its mcp_<serveur>_ prefix). */
  label: string;
  mode: ToolMode;
}

/** What a workspace or a persona decides about the tools (step 60). */
export interface ToolRules {
  /** The only tools offered; null: all of them. */
  allowed_tools: string[] | null;
  /** Modes that replace those decided above it. */
  tool_modes: Record<string, ToolMode>;
}

/** Whether a tool is offered to the model: allowed by the workspace and by the persona. */
export const isOffered = (name: string, rules: (ToolRules | null | undefined)[]) =>
  rules.every(
    (r) =>
      !r || ((r.allowed_tools?.includes(name) ?? true) && r.tool_modes[name] !== "forbidden"),
  );

export const TOOLS_KEY = ["admin", "tools"];
export const USABLE_TOOLS_KEY = ["tools"];

/** The tools a model can be given (not forbidden), with their general mode. */
export const listUsableTools = () =>
  apiRequest<ToolInfo[]>("/tools");

export const listTools = () => apiRequest<ToolInfo[]>("/admin/tools");

export const setToolMode = (name: string, mode: ToolMode) =>
  apiRequest<ToolInfo>(`/admin/tools/${encodeURIComponent(name)}`, {
    method: "PUT",
    json: { mode },
  });

/** The user's answer to a call waiting in one of their answers. */
export type ToolDecision = "allow" | "deny" | "allow_conversation";

export const decideToolCall = (approvalId: string, decision: ToolDecision) =>
  apiRequest<void>(`/tool-calls/${encodeURIComponent(approvalId)}/decision`, {
    method: "POST",
    json: { decision },
  });
