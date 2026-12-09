import { useTranslation } from "react-i18next";
import { CircleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ArtifactType } from "../api/artifacts.ts";
import { FRAME_URL, frameDocument, readFrameMessage } from "../artifacts/frameDocument.ts";
import { fontData, librariesFor } from "../artifacts/libraries.ts";
import { type Compiled, compileReact } from "../artifacts/reactCompile.ts";
import Spinner from "../components/ui/Spinner.tsx";
import { useEffectiveTheme } from "../theme/useEffectiveTheme.ts";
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
  /** Visuals (step 36a): sendPrompt() exists in the frame and its questions arrive here. */
  onPrompt?: (text: string) => void;
};

/** At most one question from a frame in this time (step 36a). */
export const PROMPT_INTERVAL_MS = 1500;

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
  onPrompt,
}: ArtifactFrameProps) {
  const { t, i18n } = useTranslation("chat");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frameReady, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const mode = useEffectiveTheme();
  const bridge = !!onPrompt;
  const promptRef = useRef(onPrompt);
  useEffect(() => {
    promptRef.current = onPrompt;
  }, [onPrompt]);
  const lastPrompt = useRef(0);
  // Set by a question, cleared once the focus has left the frame: one question per click.
  const used = useRef(false);
  // The libraries and the font are read once by the application, then written in the document.
  const [parts, setParts] = useState<{ type: ArtifactType; libraries: string[]; font: string | null } | null>(null);
  const [partsError, setPartsError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    Promise.all([librariesFor(type), fontData()]).then(
      ([libraries, font]) => current && setParts({ type, libraries, font }),
      (failure: Error) => current && setPartsError(failure.message),
    );
    return () => {
      current = false;
    };
  }, [type]);
  // React artifacts (step 37): the component is compiled first (an error is shown in the frame).
  const [compiled, setCompiled] = useState<{ content: string; result: Compiled } | null>(null);
  useEffect(() => {
    if (type !== "react") return;
    let current = true;
    void compileReact(content).then((result) => current && setCompiled({ content, result }));
    return () => {
      current = false;
    };
  }, [type, content]);
  const compiledNow = compiled?.content === content ? compiled.result : null;
  const ready = parts?.type === type && (type !== "react" || compiledNow) ? parts : null;
  const html = useMemo(
    () =>
      ready
        ? frameDocument(type, content, {
            mode,
            lang: i18n.language,
            font: ready.font,
            libraries: ready.libraries,
            labels: {
              invalidDiagram: t("artifact.invalid_diagram"),
              invalidChart: t("artifact.invalid_chart"),
              notJson: t("artifact.not_json"),
              chartShape: t("artifact.chart_shape"),
              invalidComponent: t("artifact.invalid_component"),
              noComponent: t("artifact.no_component"),
              runtimeError: t("artifact.runtime_error"),
              unknownModule: t("artifact.unknown_module", { module: "{module}" }),
              invalidApp: t("artifact.invalid_app"),
              appJson: t("artifact.not_json"),
              appShape: t("artifact.app_shape"),
              appIndex: t("artifact.app_index"),
            },
            bridge,
            compiled: compiledNow ?? undefined,
          })
        : "",
    [ready, type, content, mode, i18n.language, t, bridge, compiledNow],
  );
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
    if (frameReady || !html) return;
    const timer = window.setTimeout(() => setBlocked(true), READY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [frameReady, generation, html]);

  // A layout effect: the listener knows the new document before the new frame can ask for it.
  useLayoutEffect(() => {
    function onMessage(event: MessageEvent) {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const message = readFrameMessage(event.data);
      if (!message) return;
      if (message.type === "artifact:ready") {
        setReady(true);
        setBlocked(false);
        frame.contentWindow?.postMessage({ type: "artifact:render", html: shownHtml }, "*");
      } else if (message.type === "artifact:prompt") {
        // Only after a real click in this frame (it then gets the focus), once per click, and
        // not too often: a visual can never send questions on its own.
        const now = Date.now();
        if (!promptRef.current || used.current || document.activeElement !== frame) return;
        if (now - lastPrompt.current < PROMPT_INTERVAL_MS) return;
        lastPrompt.current = now;
        frame.blur(); // a new click is needed for the next one
        used.current = document.activeElement === frame;
        promptRef.current(message.text);
      } else if (message.type === "artifact:height") {
        setHeight(Math.max(MIN_HEIGHT, message.height));
      } else {
        setError(message.message);
      }
    }
    // Where blur() could not take the focus away, it must go elsewhere first.
    const onFocusElsewhere = (event: FocusEvent) => {
      if (event.target !== frameRef.current) used.current = false;
    };
    document.addEventListener("focusin", onFocusElsewhere);
    window.addEventListener("message", onMessage);
    return () => {
      document.removeEventListener("focusin", onFocusElsewhere);
      window.removeEventListener("message", onMessage);
    };
  }, [shownHtml]);

  const style = fitContent ? { height: Math.min(height ?? 160, maxHeight) } : undefined;
  if (partsError)
    return (
      <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
        <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
        <span>{t("artifact.libraries_failed", { error: partsError })}</span>
      </p>
    );
  // The frame is created only once its document is ready (it asks for it as soon as it loads).
  if (!html)
    return (
      <div className={cn("flex items-center justify-center py-10", !fitContent && "h-full")}>
        <Spinner size={24} />
      </div>
    );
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
