import type { Workspace, WorkspaceSwitch } from "../api/workspaces.ts";

/** What a conversation offers the model (menu « + » of the message input), saved with it at
 * its next message. */
export type ConversationSwitch = WorkspaceSwitch | "autofix";
export type Switches = Record<ConversationSwitch, boolean>;

/** The values of a new conversation: those of its workspace (step 41); everything is on where
 * it says nothing, and « Corriger automatiquement » always starts on. */
export function defaultSwitches(workspace: Workspace | undefined): Switches {
  return {
    artifacts: true,
    visuals: true,
    cards: true,
    documents: true,
    mcp: true,
    ...workspace?.switches,
    autofix: true,
  };
}
