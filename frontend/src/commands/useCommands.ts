import { useQuery } from "@tanstack/react-query";
import { type Command, COMMANDS_KEY, listCommands } from "../api/commands.ts";

const NONE: Command[] = [];

/** The user's commands, for the list opened by "/" in the composer (empty until loaded). */
export function useCommands(): Command[] {
  return useQuery({ queryKey: COMMANDS_KEY, queryFn: listCommands }).data ?? NONE;
}
