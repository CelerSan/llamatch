/**
 * Whether the Llamatch server answers. Anything odd (a failed call, the network lost, coming
 * back to the page) leads to asking `/api/health`, and only its answer counts: one failed call
 * alone never announces an outage. Once the server is down, it is asked until it answers.
 */
import { useSyncExternalStore } from "react";

const TIMEOUT_MS = 5_000;
/** Before the second try, which decides. */
const CONFIRM_MS = 1_000;
/** Between two tries while the server is down. */
const RETRY_MS = 3_000;
/** While the page is looked at: an outage is seen even if nothing is clicked. */
const HEARTBEAT_MS = 30_000;

let down = false;
/** The watch in progress; 0: none (e.g. a component shown alone in a test). */
let watch = 0;
let lastWatch = 0;
/** The watch whose check is running. */
let checking = 0;
const listeners = new Set<() => void>();
const backListeners = new Set<() => void>();

function setDown(next: boolean) {
  if (down === next) return;
  down = next;
  listeners.forEach((listener) => listener());
  if (!next && watch) backListeners.forEach((listener) => listener());
}

async function answers(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch("/api/health", { credentials: "same-origin", signal: controller.signal });
    return response.ok && ((await response.json()) as { status?: string }).status === "ok";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** To call when something looks wrong: checks the server, until it answers. */
export async function suspectServer() {
  const mine = watch;
  if (!mine || checking === mine) return;
  checking = mine;
  for (let failures = 0; ; ) {
    const ok = await answers();
    if (watch !== mine) return;
    if (ok) break;
    failures += 1;
    if (failures > 1) setDown(true);
    await new Promise((resolve) => setTimeout(resolve, failures > 1 ? RETRY_MS : CONFIRM_MS));
    if (watch !== mine) return;
  }
  checking = 0;
  setDown(false);
}

/** Starts watching; returns what stops it. */
export function watchServer(): () => void {
  const mine = ++lastWatch;
  watch = mine;
  const check = () => {
    if (document.visibilityState === "visible") void suspectServer();
  };
  const timer = setInterval(check, HEARTBEAT_MS);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("offline", check);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("offline", check);
    if (watch !== mine) return;
    watch = 0;
    setDown(false);
  };
}

/** Runs `listener` each time the server answers again. */
export function onServerBack(listener: () => void): () => void {
  backListeners.add(listener);
  return () => void backListeners.delete(listener);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useServerDown = () => useSyncExternalStore(subscribe, () => down);
