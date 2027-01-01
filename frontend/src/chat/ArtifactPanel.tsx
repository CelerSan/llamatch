import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileArchive, FileCode, FileImage, FileText, Globe, MessageSquareCode, Pencil, Sheet, TriangleAlert, X } from "lucide-react";
import { type KeyboardEvent, lazy, type PointerEvent, Suspense, useLayoutEffect, useRef, useState } from "react";
import {
  artifactDetailKeys,
  artifactKeys,
  createVersion,
  listVersions,
  readArtifact,
} from "../api/artifacts.ts";
import { type ExportFormat, exportFile, exportFormats, saveFile, sourceExtension } from "../artifacts/artifactExport.ts";
import { hasPreview } from "../artifacts/frameDocument.ts";
import DropdownMenu from "../components/ui/DropdownMenu.tsx";
import Button from "../components/ui/Button.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import ArtifactCompare from "./ArtifactCompare.tsx";
import SegmentedControl from "../components/ui/SegmentedControl.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import ArtifactCodeView from "./ArtifactCodeView.tsx";
import ArtifactPreview from "./ArtifactPreview.tsx";
import type { ArtifactPanelState } from "./artifactPanelContext.ts";
import { useConfirmLeave, useUnsavedChanges } from "../unsaved/unsavedContext.ts";
import { clampWidth, fitsBeside, loadWidth, saveWidth } from "./artifactPanelWidth.ts";
import { cn } from "../components/ui/cn.ts";
import { frameLabels } from "./frameLabels.ts";

type View = "preview" | "code" | "diff";

const FORMAT_ICONS: Record<ExportFormat, typeof Download> = {
  source: FileCode,
  html: Globe,
  zip: FileArchive,
  png: FileImage,
  svg: FileImage,
  csv: Sheet,
};

// The editor (CodeMirror, step 38) is loaded only when someone edits.
const ArtifactEditor = lazy(() => import("./ArtifactEditor.tsx"));

/**
 * The side panel of an artifact (step 35): its preview or its code, any of its versions.
 * Resizable by its left edge (mouse or arrow keys). It covers the conversation where both do
 * not fit side by side, and the whole screen on a phone.
 */
export default function ArtifactPanel({
  shown,
  onVersion,
  onClose,
  onAsk,
  reserved = 0,
}: {
  shown: ArtifactPanelState;
  onVersion: (version: number) => void;
  onClose: () => void;
  /** « Demander une modification » (step 38): the message input gets "@art_x". */
  onAsk?: (id: string) => void;
  /** Width taken by another panel of the page (the tree of the conversation). */
  reserved?: number;
}) {
  const { t, i18n } = useTranslation("chat");
  const notify = useToast();
  const queryClient = useQueryClient();
  // Step 38: the text being edited (null: not editing).
  const [draft, setDraft] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [pageWidth, setPageWidth] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const page = panelRef.current?.parentElement;
    if (!page) return;
    const measure = () => setPageWidth(page.clientWidth || window.innerWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, []);
  const room = pageWidth - reserved;
  const beside = fitsBeside(room);
  // The width the user chose; what is shown follows the room there is.
  const [chosenWidth, setChosenWidth] = useState(loadWidth);
  const width = clampWidth(chosenWidth, room);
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
  const compared = (versions.data?.length ?? 0) > 1;
  const wanted = chosenView === "diff" && !compared ? null : chosenView;
  const view: View = !previewable && wanted !== "diff" ? "code" : (wanted ?? "preview");
  const editing = draft !== null && view === "code";
  const save = useMutation({
    mutationFn: (content: string) => createVersion(shown.id, content),
    onSuccess: (created) => {
      queryClient.setQueryData(artifactDetailKeys.version(shown.id, created.version), created);
      queryClient.setQueryData(artifactDetailKeys.version(shown.id, null), created);
      void queryClient.invalidateQueries({ queryKey: artifactDetailKeys.versions(shown.id) });
      void queryClient.invalidateQueries({ queryKey: artifactKeys.list(created.conversation_id) });
      setDraft(null);
      if (previewable) setView("preview");
      onVersion(created.version);
      notify({ title: t("artifact.saved", { version: created.version }), tone: "success" });
    },
    onError: (error: Error) => notify({ title: t("artifact.save_failed"), description: error.message, tone: "error" }),
  });

  const confirmLeave = useConfirmLeave();
  useUnsavedChanges(draft !== null && artifact !== undefined && draft !== artifact.content, () =>
    save.mutateAsync(draft ?? "").then(
      () => true,
      () => false, // the reason is in the notification
    ),
  );
  const close = () => confirmLeave(onClose);
  // The message input is under a panel that covers the conversation: it closes first.
  const ask = () => {
    if (beside) onAsk?.(shown.id);
    else
      confirmLeave(() => {
        onClose();
        onAsk?.(shown.id);
      });
  };

  // Step 39: one download at a time (an image is drawn first, which takes a moment).
  const [exporting, setExporting] = useState(false);
  async function download(format: ExportFormat) {
    if (!artifact) return;
    setExporting(true);
    try {
      const file = await exportFile(format, artifact, frameLabels(t), i18n.language);
      saveFile(file.name, file.blob);
    } catch (error) {
      notify({
        title: t("artifact.download_failed"),
        description: error instanceof Error ? error.message : String(error),
        tone: "error",
      });
    } finally {
      setExporting(false);
    }
  }

  function resizeTo(next: number) {
    const clamped = clampWidth(next, room);
    setChosenWidth(clamped);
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
      ref={panelRef}
      aria-label={t("artifact.panel", { title })}
      style={beside ? { width } : undefined}
      // Escape inside the panel closes it (and marks the key as used: the answer goes on).
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          close();
        }
      }}
      className={cn(
        "@container flex h-full flex-col border-l border-border bg-surface max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full!",
        beside ? "relative shrink-0" : "absolute inset-0 z-20",
      )}
    >
      {beside && <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("artifact.resize")}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={resizeWithKeys}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none hover:bg-accent-soft focus-visible:bg-accent-soft max-md:hidden"
      />}
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        {/* In a narrow panel, a phone included: the title and the closing button, then the tools on their own line. */}
        <div className="min-w-0 flex-1 @max-lg:-order-2 @max-lg:basis-[calc(100%-3.5rem)]">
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
              onChange={(event) => {
                const version = Number(event.target.value);
                confirmLeave(() => {
                  setDraft(null); // an edit belongs to the version it started from
                  onVersion(version);
                });
              }}
              className="h-8 rounded-md border border-border bg-surface px-2 text-sm text-fg"
            >
              {versions.data.map((v) => (
                <option key={v.number} value={v.number}>
                  {t(v.author === "user" ? "artifact.version_option_user" : "artifact.version_option", {
                    version: v.number,
                  })}
                  {v.incomplete ? ` (${t("artifact.incomplete")})` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {(previewable || compared) && (
          <SegmentedControl<View>
            label={t("artifact.view")}
            value={view}
            onChange={setView}
            options={[
              ...(previewable ? [{ value: "preview" as const, label: t("artifact.preview") }] : []),
              { value: "code", label: t("artifact.code") },
              ...(compared ? [{ value: "diff" as const, label: t("artifact.diff") }] : []),
            ]}
          />
        )}
        {artifact && (
          <DropdownMenu
            label={t("artifact.download")}
            align="end"
            trigger={
              <IconButton
                label={t("artifact.download")}
                icon={exporting ? <Spinner size={16} /> : <Download size={18} aria-hidden />}
                size="sm"
                disabled={exporting}
              />
            }
            items={exportFormats(artifact.type, artifact.content).map((format) => {
              const Icon = format === "source" && artifact.type === "markdown" ? FileText : FORMAT_ICONS[format];
              return {
                label: t(`artifact.export_formats.${format}`, {
                  extension: sourceExtension(artifact.type, artifact.content),
                }),
                icon: <Icon aria-hidden />,
                onSelect: () => void download(format),
              };
            })}
          />
        )}
        {onAsk && (
          <IconButton
            label={t("artifact.ask_change")}
            icon={<MessageSquareCode size={18} aria-hidden />}
            size="sm"
            onClick={ask}
          />
        )}
        <IconButton
          label={t("artifact.close")}
          icon={<X size={18} aria-hidden />}
          size="sm"
          onClick={close}
          className="@max-lg:-order-1"
        />
      </header>
      {artifact?.incomplete && (
        <p className="flex shrink-0 items-start gap-2 bg-warning-soft px-4 py-2 text-sm text-warning">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          {t("artifact.incomplete_note")}
        </p>
      )}
      {artifact && view === "code" && (
        <div className="flex shrink-0 items-center justify-end gap-2 border-b border-border px-4 py-2">
          {editing ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)} disabled={save.isPending}>
                {t("artifact.cancel_edit")}
              </Button>
              <Button
                size="sm"
                loading={save.isPending}
                disabled={draft === artifact.content}
                onClick={() => save.mutate(draft)}
              >
                {t("artifact.save")}
              </Button>
            </>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              icon={<Pencil size={16} aria-hidden />}
              onClick={() => setDraft(artifact.content)}
            >
              {t("artifact.edit")}
            </Button>
          )}
        </div>
      )}
      <div className={cn("min-h-0 flex-1 p-4", editing ? "flex flex-col" : "overflow-y-auto")} data-scroll-area>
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
        {artifact && view === "preview" && (
          <ArtifactPreview type={artifact.type} content={artifact.content} title={artifact.title} />
        )}
        {artifact && view === "code" && !editing && <ArtifactCodeView type={artifact.type} content={artifact.content} />}
        {artifact && editing && (
          <Suspense
            fallback={
              <div className="flex justify-center py-10">
                <Spinner size={24} />
              </div>
            }
          >
            <ArtifactEditor
              key={`${artifact.id}:${artifact.version}`}
              type={artifact.type}
              // What was typed stays, whatever was shown meanwhile (preview, newer version).
              value={draft ?? artifact.content}
              label={t("artifact.editor", { title: artifact.title })}
              onChange={setDraft}
            />
          </Suspense>
        )}
        {artifact && view === "diff" && versions.data && (
          <ArtifactCompare key={artifact.version} artifact={artifact} versions={versions.data} />
        )}
      </div>
    </aside>
  );
}
