import { useQuery } from "@tanstack/react-query";
import { dictationKey, getDictation } from "../api/stt.ts";

/** Whether the user can dictate here, and whether a dictated message is sent at once. */
export const useDictationStatus = () =>
  useQuery({ queryKey: dictationKey, queryFn: getDictation, staleTime: 60_000 }).data;
