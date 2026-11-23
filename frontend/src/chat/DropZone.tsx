import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import { type DragEvent, type ReactNode, useRef, useState } from "react";
import { cn } from "../components/ui/cn.ts";

function hasFiles(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

type DropZoneProps = {
  onFiles: (files: File[]) => void;
  /** What can be dropped (shown under the title). */
  hint: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
};

/** While files are dragged over it, the area shows a clear "drop here" panel; dropping them
 * anywhere in it adds them to the message. */
export default function DropZone({ onFiles, hint, disabled = false, className, children }: DropZoneProps) {
  const { t } = useTranslation("chat");
  const [over, setOver] = useState(false);
  const depth = useRef(0); // dragenter/dragleave fire for every child crossed

  function onDragEnter(event: DragEvent) {
    if (disabled || !hasFiles(event)) return;
    event.preventDefault();
    depth.current += 1;
    setOver(true);
  }

  function onDragLeave(event: DragEvent) {
    if (disabled || !hasFiles(event)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  }

  function onDrop(event: DragEvent) {
    depth.current = 0;
    setOver(false);
    if (disabled || !event.dataTransfer.files.length) return;
    event.preventDefault();
    onFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <div
      className={cn("relative", className)}
      onDragEnter={onDragEnter}
      onDragOver={(event) => {
        if (!disabled && hasFiles(event)) event.preventDefault(); // allows dropping
      }}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {children}
      {over && (
        <div
          className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-accent bg-accent-soft text-accent-strong"
          data-testid="drop-overlay"
        >
          <Upload size={32} aria-hidden />
          <p className="text-lg font-medium">{t("files.drop_here")}</p>
          <p className="text-sm">{hint}</p>
        </div>
      )}
    </div>
  );
}
