import i18n from "../i18n/index.ts";

import { useSyncExternalStore } from "react";
import { speak } from "../api/tts.ts";
import { cleanForSpeech, splitForSpeech } from "./speechText.ts";

export type SpeechState = "idle" | "loading" | "playing";

/** What plays the audio (an HTMLAudioElement in the browser; replaced in tests). */
export interface AudioOutput {
  play(): Promise<void>;
  pause(): void;
  onended: ((event: Event) => unknown) | null;
  onerror: ((event: Event | string) => unknown) | null;
}

let createAudio: (url: string) => AudioOutput = (url) => new Audio(url);

/** Tests: replaces the audio output (jsdom cannot play sound). */
export function setAudioFactory(factory: (url: string) => AudioOutput) {
  createAudio = factory;
}

type Snapshot = { key: string | null; state: SpeechState };
const IDLE: Snapshot = { key: null, state: "idle" };

/** One reading at a time for the whole application: starting another one stops the first.
 * Parts are fetched one ahead, so the next sentence is ready when the current one ends. */
class SpeechPlayer {
  private snapshot: Snapshot = IDLE;
  private listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private audio: AudioOutput | null = null;
  private stopCurrent: (() => void) | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  private set(snapshot: Snapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }

  stop() {
    this.controller?.abort();
    this.controller = null;
    this.audio?.pause();
    this.audio = null;
    this.stopCurrent?.();
    this.stopCurrent = null;
    if (this.snapshot.key !== null) this.set(IDLE);
  }

  /** Reads `markdown` aloud. Resolves when the reading ends or is stopped; rejects with a
   * message to show when it fails. */
  async play(key: string, markdown: string): Promise<void> {
    this.stop();
    const parts = splitForSpeech(cleanForSpeech(markdown));
    if (!parts.length) throw new Error(i18n.t("chat:speech.nothing"));
    const controller = new AbortController();
    this.controller = controller;
    this.set({ key, state: "loading" });
    const fetchPart = (index: number) => speak(parts[index], controller.signal);
    try {
      let next: Promise<Blob> | null = fetchPart(0);
      for (let index = 0; next; index += 1) {
        const blob = await next;
        if (controller.signal.aborted) return;
        next = index + 1 < parts.length ? fetchPart(index + 1) : null;
        next?.catch(() => undefined); // handled when awaited
        await this.playBlob(blob, key, controller);
        if (controller.signal.aborted) return;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      throw error instanceof Error ? error : new Error(i18n.t("chat:speech.failed"));
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this.audio = null;
        this.set(IDLE);
      }
    }
  }

  private playBlob(blob: Blob, key: string, controller: AbortController) {
    const url = URL.createObjectURL(blob);
    return new Promise<void>((resolve, reject) => {
      const audio = createAudio(url);
      this.audio = audio;
      const done = () => {
        URL.revokeObjectURL(url);
        this.stopCurrent = null;
      };
      this.stopCurrent = () => {
        done();
        resolve();
      };
      audio.onended = () => {
        done();
        resolve();
      };
      audio.onerror = () => {
        done();
        reject(new Error(i18n.t("chat:speech.unreadable")));
      };
      audio
        .play()
        .then(() => {
          if (!controller.signal.aborted) this.set({ key, state: "playing" });
        })
        .catch(() => {
          done();
          reject(new Error(i18n.t("chat:speech.refused")));
        });
    });
  }
}

export const speechPlayer = new SpeechPlayer();

/** Reading state of the message `key` ("idle" when another message, or none, is read). */
export function useSpeechState(key: string): SpeechState {
  const snapshot = useSyncExternalStore(speechPlayer.subscribe, speechPlayer.getSnapshot);
  return snapshot.key === key ? snapshot.state : "idle";
}
