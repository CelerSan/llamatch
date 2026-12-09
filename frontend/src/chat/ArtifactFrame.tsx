import { useTranslation } from "react-i18next";
import { CircleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAME_URL, frameDocument, readFrameMessage } from "../artifacts/frameDocument.ts";
import { cn } from "../components/ui/cn.ts";

const MIN_HEIGHT = 40;
/** A frame that has not said it is ready by then was blocked (an ad blocker, a browser
 * setting): say so instead of leaving a blank box. */
export const READY_TIMEOUT_MS = 4000;

type ArtifactFrameProps = {
  type: ArtifactType;
  content: string;
  title: string;
  /** Inline preview: as tall as the artifact, up to `maxHeight`. Otherwise it fills its box. */
  fitContent?: boolean;
  maxHeight?: number;
  className?: string;
};

/**
 * An artifact drawn in an isolated frame (step 35): sandbox="allow-scripts" without
 * allow-same-origin (no access to Llamatch, its cookies or its storage), the frame page's own
 * strict policy (nothing loaded from elsewhere, no connection). The document is handed over
 * by message once the frame says it is ready; only a few messages are accepted back, and only
 * from this frame.
 */
export default function ArtifactFrame({
  type,
  content,
  title,
  fitContent = false,
  maxHeight = 600,
  className,
}: ArtifactFrameProps) {
  const { t, i18n } = useTranslation("chat");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const html = useMemo(() => frameDocument(type, content, i18n.language), [type, content, i18n.language]);
  // A new frame for each document: nothing of the previous one is kept.
  const [generation, setGeneration] = useState(0);
  const [shownHtml, setShownHtml] = useState(html);
  if (shownHtml !== html) {
    setShownHtml(html);
    setGeneration((g) => g + 1);
    setHeight(null);
    setError(null);
    setReady(false);
    setBlocked(false);
  }

  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setBlocked(true), READY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [ready, generation]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const message = readFrameMessage(event.data);
      if (!message) return;
      if (message.type === "artifact:ready") {
        setReady(true);
        setBlocked(false);
        frame.contentWindow?.postMessage({ type: "artifact:render", html: shownHtml }, "*");
      } else if (message.type === "artifact:height") {
        setHeight(Math.max(MIN_HEIGHT, message.height));
      } else {
        setError(message.message);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [shownHtml]);

  const style = fitContent ? { height: Math.min(height ?? 160, maxHeight) } : undefined;
  return (
    <div className={cn("flex min-h-0 flex-col", !fitContent && "h-full", className)}>
      <iframe
        key={generation}
        ref={frameRef}
        title={t("artifact.frame_title", { title })}
        src={FRAME_URL}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className={cn("w-full rounded-lg border border-border bg-surface", !fitContent && "min-h-0 flex-1")}
        style={style}
      />
      {blocked && (
        <p role="alert" className="mt-2 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("artifact.blocked")}</span>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("artifact.error", { error })}</span>
        </p>
      )}
    </div>
  );
}
