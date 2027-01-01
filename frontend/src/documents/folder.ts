import { MAX_FILE_MB } from "../api/attachments.ts";
import { READABLE_EXTENSIONS } from "../api/documents.ts";

/** Ticked at first when importing a folder; the other readable types (code, settings…) can be
 * ticked by hand. */
const USUAL = [".pdf", ".docx", ".pptx", ".md", ".markdown", ".txt", ".rst", ".csv", ".tsv"];

export const isUsual = (extension: string) => USUAL.includes(extension);

export const extensionOf = (name: string) => /\.[^.]+$/.exec(name)?.[0].toLowerCase() ?? "";

export type FolderContent = {
  name: string;
  /** Readable files by extension, the usual types first. */
  byExtension: [string, File[]][];
  tooBig: number;
};

/** Sorts the files of a chosen folder. Hidden files and folders (.git…), empty files and types
 * the server cannot read are left out. */
export function readFolder(files: File[]): FolderContent {
  const groups = new Map<string, File[]>();
  let tooBig = 0;
  for (const file of files) {
    const extension = extensionOf(file.name);
    const inside = file.webkitRelativePath.split("/").slice(1);
    if (inside.some((part) => part.startsWith(".") || part === "node_modules")) continue;
    if (!READABLE_EXTENSIONS.includes(extension) || file.size === 0) continue;
    if (file.size > MAX_FILE_MB * 1024 * 1024) tooBig += 1;
    else groups.set(extension, [...(groups.get(extension) ?? []), file]);
  }
  const rank = (extension: string) => (isUsual(extension) ? USUAL.indexOf(extension) : USUAL.length);
  return {
    name: files[0]?.webkitRelativePath.split("/")[0] ?? "",
    byExtension: [...groups].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b)),
    tooBig,
  };
}
