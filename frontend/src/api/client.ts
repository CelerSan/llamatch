/** Single entry point for every call to the Llamatch API. */
import i18n, { currentLanguage } from "../i18n/index.ts";
import { suspectServer } from "./serverLink.ts";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface ApiRequestInit extends RequestInit {
  /** Sent as JSON, instead of `body`. */
  json?: unknown;
  /** Do not announce a 401 to the app (used by login and the initial "who am I" call). */
  ignoreUnauthorized?: boolean;
}

/** FastAPI errors: a string, or a list of field errors (422) whose `msg` is in French when
 * it comes from Llamatch's own validators ("Value error, …"). */
function detailMessage(detail: unknown): string | null {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => (item as { msg?: unknown })?.msg)
      .filter((msg): msg is string => typeof msg === "string")
      .map((msg) => msg.replace(/^Value error, /, ""));
    if (messages.length) return messages.join(" ");
  }
  return null;
}

/** The language chosen in the interface (step 33e): the server writes its messages in it. */
export function languageHeader(): Record<string, string> {
  return { "Accept-Language": currentLanguage() };
}

/** The error for a server that cannot be reached (which is then checked). */
export function unreachable(): ApiError {
  void suspectServer();
  return new ApiError(0, i18n.t("common:errors.unreachable"));
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();

/** Registers a callback run whenever the API answers 401 (session missing or expired). */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

/** The ApiError for a non-2xx response (French message from the backend when there is one).
 * A 401 is announced to the app unless `ignoreUnauthorized`. */
export async function errorFromResponse(
  response: Response,
  ignoreUnauthorized = false,
): Promise<ApiError> {
  let message = i18n.t("common:errors.status", { status: response.status });
  try {
    const body = (await response.json()) as { detail?: unknown };
    message = detailMessage(body.detail) ?? message;
  } catch {
    // Body is not JSON: keep the generic message. Written by a proxy, not by Llamatch, when it
    // is a server error.
    if (response.status >= 500) void suspectServer();
  }
  if (response.status === 401 && !ignoreUnauthorized) {
    unauthorizedListeners.forEach((listener) => listener());
  }
  return new ApiError(response.status, message);
}

/**
 * Calls `/api<path>` and returns the decoded JSON body (undefined for 204).
 * Throws an ApiError for network failures (status 0) and non-2xx responses.
 */
export async function apiRequest<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const { json, body, headers, ignoreUnauthorized, ...rest } = init;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      credentials: "same-origin",
      ...rest,
      headers: {
        Accept: "application/json",
        ...languageHeader(),
        ...(json === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      body: json === undefined ? body : JSON.stringify(json),
    });
  } catch {
    throw unreachable();
  }

  if (!response.ok) throw await errorFromResponse(response, ignoreUnauthorized);

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export interface Health {
  status: string;
  version: string;
}

export function getHealth(): Promise<Health> {
  return apiRequest<Health>("/health");
}
