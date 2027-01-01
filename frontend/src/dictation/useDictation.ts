import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { transcribe } from "../api/stt.ts";
import { speechPlayer } from "../chat/speechPlayer.ts";

export type DictationState = "idle" | "asking" | "recording" | "transcribing";

/** A longer dictation ends by itself (its text is kept). */
export const MAX_DURATION = 10 * 60 * 1000;
const BITS_PER_SECOND = 32_000; // plenty for a voice: 10 minutes ≈ 2.4 MB

const REASONS: Record<string, "denied" | "no_microphone"> = {
  NotAllowedError: "denied",
  SecurityError: "denied",
  NotFoundError: "no_microphone",
};

type Session = { cancelled: boolean; recorder: MediaRecorder | null };

/** Records the microphone, then hands the transcribed text to `onText`. The microphone is
 * released as soon as the recording ends, is cancelled, or the page is left. */
export function useDictation(onText: (text: string) => void) {
  const { t } = useTranslation("chat");
  const [state, setState] = useState<DictationState>("idle");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const session = useRef<Session | null>(null);
  // The text may come long after the click: it goes to the input as it is by then.
  const latest = useRef(onText);
  useEffect(() => {
    latest.current = onText;
  });
  useEffect(() => () => abandon(session.current), []);

  function fail(reason: string) {
    setState("idle");
    setError(reason);
  }

  async function start() {
    setError(null);
    // Browsers only give the microphone to HTTPS pages and to localhost.
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      fail(t("dictation.insecure"));
      return;
    }
    const mine: Session = { cancelled: false, recorder: null };
    session.current = mine;
    speechPlayer.stop(); // an answer read aloud would be recorded
    setState("asking");
    let opened: MediaStream | null = null;
    try {
      opened = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (mine.cancelled) {
        release(opened);
        return;
      }
      record(mine, opened);
    } catch (error) {
      if (opened) release(opened);
      if (mine.cancelled) return;
      const reason = REASONS[(error as Error).name] ?? "unavailable";
      fail(t(`dictation.${reason}`));
    }
  }

  function record(mine: Session, opened: MediaStream) {
    const recorder = new MediaRecorder(opened, { audioBitsPerSecond: BITS_PER_SECOND });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const limit = setTimeout(() => finish(mine), MAX_DURATION);
    recorder.onstop = () => {
      clearTimeout(limit);
      release(opened);
      if (mine.cancelled) return;
      setStream(null);
      setState("transcribing");
      transcribe(new Blob(parts, { type: recorder.mimeType }))
        .then((text) => {
          if (mine.cancelled) return;
          if (!text) {
            fail(t("dictation.no_speech"));
            return;
          }
          setState("idle");
          latest.current(text);
        })
        .catch((error: Error) => {
          if (!mine.cancelled) fail(error.message);
        });
    };
    recorder.start();
    mine.recorder = recorder;
    setStream(opened);
    setState("recording");
  }

  return {
    state,
    /** Why the last dictation gave nothing (until the next one). */
    error,
    /** The microphone while it records (to show the sound level). */
    stream,
    start: () => void start(),
    stop: () => finish(session.current),
    cancel: () => {
      abandon(session.current);
      setStream(null);
      setState("idle");
    },
  };
}

function finish(session: Session | null) {
  if (session?.recorder && session.recorder.state !== "inactive") session.recorder.stop();
}

function abandon(session: Session | null) {
  if (!session) return;
  session.cancelled = true;
  finish(session);
}

function release(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
}
