import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import IconButton from "../components/ui/IconButton.tsx";
import { type Uploads, uploadsDone } from "./useUploads.ts";

/** How the files being sent are doing, then what became of them. */
export default function UploadSummary({ uploads, onHide }: { uploads: Uploads; onHide: () => void }) {
  const { t } = useTranslation("documents");
  if (uploads.total === 0) return null;
  const done = uploadsDone(uploads);
  const running = done < uploads.total;
  return (
    <div role="status" className="space-y-2 rounded-xl bg-surface p-4 text-sm ring-1 ring-border">
      <div className="flex items-center justify-between gap-3">
        <p>
          {running
            ? t("sending", { done, total: uploads.total })
            : [
                uploads.added > 0 && t("sent", { count: uploads.added }),
                uploads.already > 0 && t("already", { count: uploads.already }),
              ]
                .filter(Boolean)
                .join(" · ") || t("refused_title")}
        </p>
        {!running && (
          <IconButton label={t("hide")} icon={<X size={16} aria-hidden />} size="sm" onClick={onHide} />
        )}
      </div>
      {running && (
        <progress
          className="h-1.5 w-full accent-accent"
          value={done}
          max={uploads.total}
          aria-label={t("sending", { done, total: uploads.total })}
        />
      )}
      {uploads.refused.length > 0 && (
        <ul className="max-h-40 space-y-1 overflow-y-auto text-danger">
          {uploads.refused.map((file, index) => (
            <li key={index}>
              <span className="font-medium">{file.name}</span> : {file.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
