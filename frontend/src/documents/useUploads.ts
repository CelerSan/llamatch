import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import i18n from "../i18n/index.ts";
import { MAX_FILE_MB } from "../api/attachments.ts";
import { ApiError } from "../api/client.ts";
import { documentsKey, uploadDocument } from "../api/documents.ts";

export type Uploads = {
  total: number;
  added: number;
  /** Already in the workspace: skipped. */
  already: number;
  refused: { name: string; message: string }[];
};

const NONE: Uploads = { total: 0, added: 0, already: 0, refused: [] };

export const uploadsDone = (u: Uploads) => u.added + u.already + u.refused.length;

/** Sends files to the documents of a workspace, one after the other, counting them. */
export function useUploads(workspaceId: string) {
  const queryClient = useQueryClient();
  const [uploads, setUploads] = useState<Uploads>(NONE);
  const queue = useRef<File[]>([]);
  const running = useRef(false);

  async function run() {
    running.current = true;
    for (let file = queue.current.shift(); file; file = queue.current.shift()) {
      const name = file.webkitRelativePath || file.name;
      try {
        if (file.size > MAX_FILE_MB * 1024 * 1024)
          throw new ApiError(0, i18n.t("common:files.too_big", { max: MAX_FILE_MB }));
        await uploadDocument(workspaceId, file);
        setUploads((u) => ({ ...u, added: u.added + 1 }));
      } catch (error) {
        if (error instanceof ApiError && error.status === 409)
          setUploads((u) => ({ ...u, already: u.already + 1 }));
        else {
          const message = (error as Error).message;
          setUploads((u) => ({ ...u, refused: [...u.refused, { name, message }] }));
        }
      }
      void queryClient.invalidateQueries({ queryKey: documentsKey(workspaceId) });
    }
    running.current = false;
  }

  return {
    uploads,
    add(files: File[]) {
      if (files.length === 0) return;
      const fresh = !running.current; // the previous files are done: count from zero
      setUploads((u) => ({ ...(fresh ? NONE : u), total: (fresh ? 0 : u.total) + files.length }));
      queue.current.push(...files);
      if (fresh) void run();
    },
    clear: () => setUploads(NONE),
  };
}
