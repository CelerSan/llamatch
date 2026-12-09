import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PanelRight, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { artifactKeys, createArtifact } from "../api/artifacts.ts";
import { visualType, type VisualState } from "../artifacts/visualText.ts";
import Button from "../components/ui/Button.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import ArtifactFrame from "./ArtifactFrame.tsx";
import { useArtifactPanel } from "./artifactPanelContext.ts";
import { useVisualControl } from "./visualContext.ts";

/** Tallest a visual is drawn in the thread. */
export const VISUAL_MAX_HEIGHT = 900;
/** Frames this far out of the screen are unloaded (a long conversation stays light). */
const NEAR_SCREEN = "800px 0px";

/** Whether the element is near the screen (always true where it cannot be known), and its
 * height when it left: the thread does not jump when its frame is unloaded. */
function useNearScreen<T extends Element>(shown: boolean) {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) setHeight(entry.boundingClientRect.height);
        setNear(entry.isIntersecting);
      },
      { rootMargin: NEAR_SCREEN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);
  return [ref, near, height] as const;
}

type VisualBlockProps = { title: string; content: string; state: VisualState };

/**
 * A visual drawn in the answer (step 36a): in the same isolated frame as the artifacts, with
 * Llamatch's colours and theme, as tall as its content. Its sendPrompt() questions go to the
 * chat. « Ouvrir comme artefact » keeps it as an artifact of the conversation.
 */
export default function VisualBlock({ title, content, state }: VisualBlockProps) {
  const { t } = useTranslation("chat");
  const control = useVisualControl();
  const panel = useArtifactPanel();
  const queryClient = useQueryClient();
  const [ref, near, height] = useNearScreen<HTMLElement>(state !== "writing");
  const shownTitle = title.replace(/_/g, " ");
  const type = visualType(content);
  const keep = useMutation({
    mutationFn: () => createArtifact(control!.conversationId, { type, title: shownTitle, content }),
    onSuccess: (artifact) => {
      void queryClient.invalidateQueries({ queryKey: artifactKeys.list(control!.conversationId) });
      panel?.open(artifact.id, null);
    },
  });

  if (state === "writing")
    return (
      <div
        role="status"
        className="my-3 flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-fg-muted"
      >
        <Spinner size={16} />
        <span>{t("visual.preparing", { title: shownTitle })}</span>
      </div>
    );
  return (
    <figure ref={ref} aria-label={t("visual.label", { title: shownTitle })} className="my-3">
      {near ? (
        <ArtifactFrame
          type={type}
          content={content}
          title={shownTitle}
          fitContent
          maxHeight={VISUAL_MAX_HEIGHT}
          onPrompt={control?.prompt}
        />
      ) : (
        <div style={{ height: height ?? 160 }} className="rounded-lg border border-border bg-surface" />
      )}
      <figcaption className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
        <span className="flex items-center gap-1.5">
          {state === "incomplete" ? (
            <>
              <TriangleAlert size={14} aria-hidden className="text-warning" />
              {t("visual.incomplete")}
            </>
          ) : (
            <>
              <Sparkles size={14} aria-hidden />
              {shownTitle}
            </>
          )}
        </span>
        {control && (
          <Button
            variant="ghost"
            size="sm"
            icon={<PanelRight size={14} aria-hidden />}
            onClick={() => keep.mutate()}
            disabled={keep.isPending}
          >
            {t("visual.open_as_artifact")}
          </Button>
        )}
      </figcaption>
      {keep.isError && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {t("visual.keep_failed", { error: keep.error.message })}
        </p>
      )}
    </figure>
  );
}
