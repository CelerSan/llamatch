import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MAX_FILE_MB } from "../api/attachments.ts";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import { type FolderContent, isUsual } from "./folder.ts";

/** After choosing a folder: which types of files to import. */
export default function FolderDialog({
  folder,
  onImport,
  onClose,
}: {
  folder: FolderContent;
  onImport: (files: File[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["documents", "common"]);
  const [ticked, setTicked] = useState(
    () => new Set(folder.byExtension.map(([extension]) => extension).filter(isUsual)),
  );
  const found = folder.byExtension.reduce((sum, [, files]) => sum + files.length, 0);
  const chosen = folder.byExtension.flatMap(([extension, files]) =>
    ticked.has(extension) ? files : [],
  );

  function toggle(extension: string) {
    const next = new Set(ticked);
    if (!next.delete(extension)) next.add(extension);
    setTicked(next);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("folder.title", { name: folder.name })}
      description={found ? t("folder.found", { count: found }) : t("folder.none")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          {found > 0 && (
            <Button disabled={chosen.length === 0} onClick={() => onImport(chosen)}>
              {t("folder.import", { count: chosen.length })}
            </Button>
          )}
        </>
      }
    >
      <div className="max-h-[50dvh] space-y-1 overflow-y-auto">
        {folder.byExtension.map(([extension, files]) => (
          <label
            key={extension}
            className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-surface-hover"
          >
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={ticked.has(extension)}
              onChange={() => toggle(extension)}
            />
            <span className="flex-1">{extension}</span>
            <span className="text-fg-muted">{files.length}</span>
          </label>
        ))}
        {folder.tooBig > 0 && (
          <p className="px-2 pt-1 text-sm text-warning">
            {t("folder.too_big", { count: folder.tooBig, max: MAX_FILE_MB })}
          </p>
        )}
      </div>
    </Dialog>
  );
}
