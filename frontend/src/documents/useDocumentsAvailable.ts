import { useQuery } from "@tanstack/react-query";
import { documentsKey, listDocuments } from "../api/documents.ts";

/** Whether this workspace has documents that can be searched: the « Documents » switch of the
 * composer is shown only then (step 48). */
export function useDocumentsAvailable(workspaceId: string | undefined): boolean {
  const documents = useQuery({
    queryKey: documentsKey(workspaceId ?? ""),
    queryFn: () => listDocuments(workspaceId!),
    enabled: !!workspaceId,
  });
  return !!documents.data?.some((d) => d.passages > 0);
}
