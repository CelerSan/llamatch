import { apiRequest } from "./client.ts";
import { downloadFile } from "./download.ts";

/** What an imported file brought (step 66). */
export interface ImportReport {
  workspace_id: string;
  workspace_name: string;
  workspace_created: boolean;
  /** When the file held a single conversation. */
  conversation_id: string | null;
  conversations: number;
  messages: number;
  artifacts: number;
  attachments: number;
  personas: number;
  documents: number;
  warnings: string[];
}

/** Sends an exported conversation (JSON) or workspace (ZIP). `workspaceId` null: the server
 * makes a new workspace for a ZIP. Everything is imported, or nothing (ApiError). */
export const importFile = (file: File, workspaceId: string | null) =>
  apiRequest<ImportReport>(
    `/import${workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""}`,
    { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } },
  );

/** Whether the file is a ZIP archive, from its first bytes (never from its name). */
export async function isArchive(file: File): Promise<boolean> {
  const start = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return start[0] === 0x50 && start[1] === 0x4b;
}

export const downloadWorkspace = (id: string) =>
  downloadFile(`/workspaces/${id}/export`, "llamatch-workspace.zip");
