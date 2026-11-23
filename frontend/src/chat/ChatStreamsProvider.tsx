import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { ChatStreams } from "./chatStreams.ts";
import { ChatStreamsContext } from "./chatStreamsContext.ts";

export default function ChatStreamsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [streams] = useState(() => new ChatStreams(queryClient));
  return <ChatStreamsContext.Provider value={streams}>{children}</ChatStreamsContext.Provider>;
}
