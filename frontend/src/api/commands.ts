import { apiRequest } from "./client.ts";

/** Instructions the user calls by starting a message with "/name" (step 62). */
export interface Command {
  /** Public id. */
  id: string;
  /** Lower case letters, digits and hyphens; unique for the user. */
  name: string;
  description: string;
  instructions: string;
  created_at: string;
  updated_at: string;
}

export type CommandInput = Pick<Command, "name" | "description" | "instructions">;

export const COMMANDS_KEY = ["commands"] as const;

/** By name. */
export const listCommands = () => apiRequest<Command[]>("/commands");

export const createCommand = (input: CommandInput) =>
  apiRequest<Command>("/commands", { method: "POST", json: input });

export const updateCommand = (id: string, input: CommandInput) =>
  apiRequest<Command>(`/commands/${id}`, { method: "PUT", json: input });

export const deleteCommand = (id: string) =>
  apiRequest<void>(`/commands/${id}`, { method: "DELETE" });

/** The command a question was sent with (its metadata "command"): kept as it was then. */
export function messageCommand(
  metadata: Record<string, unknown>,
): Pick<Command, "name" | "instructions"> | null {
  const found = metadata.command as { name?: unknown; instructions?: unknown } | null | undefined;
  return found && typeof found.name === "string" && typeof found.instructions === "string"
    ? { name: found.name, instructions: found.instructions }
    : null;
}
