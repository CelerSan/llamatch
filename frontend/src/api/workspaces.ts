import { apiRequest } from "./client.ts";
import type { ToolMode, ToolRules } from "./tools.ts";

export type WorkspaceSwitch = "artifacts" | "visuals" | "cards" | "documents" | "mcp";

/** A space of the user grouping conversations and their settings (step 40). */
export interface Workspace extends ToolRules {
  /** Public id, used in addresses (/w/:workspaceId). */
  id: string;
  name: string;
  /** Name of a Lucide icon (see workspaces/icons.ts). */
  icon: string;
  instructions: string | null;
  default_model: { provider_id: number; model: string } | null;
  /** Persona that answers in its new conversations (step 42). */
  default_persona_id: string | null;
  /** « Outils » panel of its new conversations (step 41). */
  switches: Record<WorkspaceSwitch, boolean>;
  conversation_count: number;
  created_at: string;
  updated_at: string;
}

/** Omitted: unchanged. null: removed (for a tool: back to the general mode). */
export interface WorkspaceChanges {
  name?: string;
  icon?: string;
  instructions?: string | null;
  default_model?: { provider_id: number; model: string } | null;
  default_persona_id?: string | null;
  switches?: Partial<Record<WorkspaceSwitch, boolean>>;
  tool_modes?: Record<string, ToolMode | null>;
  /** The whole list; null: every tool (step 60). */
  allowed_tools?: string[] | null;
}

export const WORKSPACES_KEY = ["workspaces"] as const;

/** Oldest first. */
export const listWorkspaces = () => apiRequest<Workspace[]>("/workspaces");

export const createWorkspace = (name: string, icon: string) =>
  apiRequest<Workspace>("/workspaces", { method: "POST", json: { name, icon } });

export const updateWorkspace = (id: string, changes: WorkspaceChanges) =>
  apiRequest<Workspace>(`/workspaces/${id}`, { method: "PATCH", json: changes });

/** Deletes it with its conversations (the interface asks first). */
export const deleteWorkspace = (id: string) =>
  apiRequest<void>(`/workspaces/${id}?confirm=true`, { method: "DELETE" });
