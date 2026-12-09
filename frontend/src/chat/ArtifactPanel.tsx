import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { TriangleAlert, X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useState } from "react";
import {
  artifactDetailKeys,
  listVersions,
  readArtifact,
} from "../api/artifacts.ts";
import { hasPreview } from "../artifacts/frameDocument.ts";
import IconButton from "../components/ui/IconButton.tsx";
import SegmentedControl from "../components/ui/SegmentedControl.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import ArtifactCodeView from "./ArtifactCodeView.tsx";
import ArtifactPreview from "./ArtifactPreview.tsx";
import type { ArtifactPanelState } from "./artifactPanelContext.ts";
import { clampWidth, loadWidth, saveWidth } from "./artifactPanelWidth.ts";

type View = "preview" | "code";

/**
 * The side panel of an artifact (step 35): its preview or its code, any of its versions.
 * Resizable by its left edge (mouse or arrow keys); the whole screen on a phone.
 */
export default function ArtifactPanel({
  shown,
  onVersion,
  onClose,
}: {
  shown: ArtifactPanelState;
  onVersion: (version: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("chat");
  const [width, setWidth] = useState(() => clampWidth(loadWidth(), window.innerWidth));
  const [chosenView, setView] = useState<View | null>(null);
  const detail = useQuery({
    queryKey: artifactDetailKeys.version(shown.id, shown.version),
    queryFn: () => readArtifact(shown.id, shown.version),
  });
  const versions = useQuery({
    queryKey: artifactDetailKeys.versions(shown.id),
    queryFn: () => listVersions(shown.id),
  });
  const artifact = detail.data;
  const previewable = artifact ? hasPreview(artifact.type) : true;
  const view: View = !previewable ? "code" : (chosenView ?? "preview");

  function resizeTo(next: number) {
    const clamped = clampWidth(next, window.innerWidth);
    setWidth(clamped);
    saveWidth(clamped);
  }

  function startResize(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    // The frame would swallow the pointer while it passes over it.
    document.body.classList.add("select-none");
    const move = (e: globalThis.PointerEvent) => resizeTo(startWidth + startX - e.clientX);
    const stop = () => {
      document.body.classList.remove("select-none");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  function resizeWithKeys(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 80 : 20;
    if (event.key === "ArrowLeft") resizeTo(width + step);
    else if (event.key === "ArrowRight") resizeTo(width - step);
    else return;
    event.preventDefault();
  }

  const title = artifact?.title ?? shown.id;
  return (
    <aside
      aria-label={t("artifact.panel", { title })}
      style={{ width }}
      // Escape inside the panel closes it (and marks the key as used: the answer goes on).
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          onClose();
        }
      }}
      className="relative flex h-full shrink-0 flex-col border-l border-border bg-surface max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full!"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("artifact.resize")}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={resizeWithKeys}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none hover:bg-accent-soft focus-visible:bg-accent-soft max-md:hidden"
      />
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium text-fg">{title}</h2>
          {artifact && (
            <p className="truncate text-xs text-fg-muted">
              {t(`artifact.types.${artifact.type}`)} · {artifact.id}
            </p>
          )}
        </div>
        {versions.data && versions.data.length > 0 && artifact && (
          <label className="flex items-center gap-1.5 text-xs text-fg-muted">
            <span className="sr-only">{t("artifact.version_choice")}</span>
            <select
              value={artifact.version}
              onChange={(event) => onVersion(Number(event.target.value))}
              className="h-8 rounded-md border border-border bg-surface px-2 text-sm text-fg"
            >
              {versions.data.map((v) => (
                <option key={v.number} value={v.number}>
                  {t("artifact.version_option", { version: v.number })}
                  {v.incomplete ? ` (${t("artifact.incomplete")})` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {previewable && (
          <SegmentedControl<View>
            label={t("artifact.view")}
            value={view}
            onChange={setView}
            options={[
              { value: "preview", label: t("artifact.preview") },
              { value: "code", label: t("artifact.code") },
            ]}
          />
        )}
        <IconButton label={t("artifact.close")} icon={<X size={18} aria-hidden />} size="sm" onClick={onClose} />
      </header>
      {artifact?.incomplete && (
        <p className="flex shrink-0 items-start gap-2 bg-warning-soft px-4 py-2 text-sm text-warning">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          {t("artifact.incomplete_note")}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-4" data-scroll-area>
        {detail.isPending && (
          <div className="flex justify-center py-10">
            <Spinner size={28} />
          </div>
        )}
        {detail.isError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {detail.error.message}
          </p>
        )}
        {artifact &&
          (view === "preview" ? (
            <ArtifactPreview type={artifact.type} content={artifact.content} title={artifact.title} />
          ) : (
            <ArtifactCodeView type={artifact.type} content={artifact.content} />
          ))}
      </div>
    </aside>
  );
}
