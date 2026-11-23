import { createContext, useContext, useSyncExternalStore } from "react";
import type { ChatStreams } from "./chatStreams.ts";

export const ChatStreamsContext = createContext<ChatStreams | null>(null);

export function useChatStreams(): ChatStreams {
  const streams = useContext(ChatStreamsContext);
  if (!streams) throw new Error("useChatStreams must be used inside <ChatStreamsProvider>");
  return streams;
}

/** The live answer of a conversation (undefined when nothing is being written). */
export function useLiveAnswer(conversationId: string) {
  const streams = useChatStreams();
  return useSyncExternalStore(streams.subscribe, () => streams.get(conversationId));
}
