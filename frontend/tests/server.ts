import { detectOs } from "../src/api/chat.ts";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

export const ADMIN = {
  id: "1",
  username: "admin",
  display_name: "Camille",
  email: null,
  role: "admin",
  must_change_password: false,
};

export const ALICE = {
  id: "2",
  username: "alice",
  display_name: "Alice",
  email: null,
  role: "user",
  must_change_password: false,
};

export const SESSIONS = [
  {
    id: 1,
    created_at: "2026-11-19T10:00:00Z",
    last_seen_at: "2026-11-19T10:05:00Z",
    expires_at: "2026-12-19T10:05:00Z",
    ip: "127.0.0.1",
    user_agent: "Firefox (ce navigateur)",
    current: true,
  },
  {
    id: 2,
    created_at: "2026-11-18T08:00:00Z",
    last_seen_at: "2026-11-18T09:00:00Z",
    expires_at: "2026-12-18T09:00:00Z",
    ip: "127.0.0.1",
    user_agent: "Chrome (autre appareil)",
    current: false,
  },
];

/** Capabilities a server did not announce. */
const NONE = { vision: null, video: null, audio: null, context_length: null };

/** Default handlers: an installed backend with a logged-in admin. Tests override them. */
export const handlers = [
  http.get("*/api/health", () =>
    HttpResponse.json({ status: "ok", version: "0.9.0", db: "ok" }),
  ),
  http.get("*/api/setup/status", () => HttpResponse.json({ needs_setup: false })),
  http.get("*/api/auth/me", () => HttpResponse.json(ADMIN)),
  http.get("*/api/auth/sessions", () => HttpResponse.json(SESSIONS)),
  http.post("*/api/auth/logout", () => new HttpResponse(null, { status: 204 })),
  http.get("*/api/auth/registration", () => HttpResponse.json({ mode: "closed" })),
  http.get("*/api/conversations", () => HttpResponse.json([])),
  http.get("*/api/preferences", () => HttpResponse.json({ theme: "system" })),
  http.get("*/api/models/default", () => HttpResponse.json(null)),
  http.get("*/api/tts", () => HttpResponse.json({ enabled: false })),
  // No MCP server by default: the « Outils MCP » switch is hidden (step 32c).
  http.get("*/api/mcp/available", () => HttpResponse.json({ available: false })),
  http.get("*/api/tools", () => HttpResponse.json([])),
  // No artifact by default (step 34).
  http.get("*/api/conversations/:id/artifacts", () => HttpResponse.json([])),
  // Libraries and font written into artifact frames (step 36): stand-ins.
  http.get("*/node_modules/*", ({ request }) =>
    HttpResponse.text(`/* ${new URL(request.url).pathname.split("/").pop()} */`),
  ),
  // The composer reads the chosen model's settings (pills « Réglages » and « Outils »).
  http.get("*/api/model-settings", () =>
    HttpResponse.json({
      defaults: { temperature: null, system_prompt: null, tools_enabled: null, excluded_tools: null },
      mine: { temperature: null, system_prompt: null, excluded_tools: null },
    }),
  ),
  http.get("*/api/admin/tools", () => HttpResponse.json([])),
  http.get("*/api/admin/video", () => HttpResponse.json({ frames: 8, media_history: "last" })),
  http.get("*/api/admin/transcription", () =>
    HttpResponse.json({ engine: "off", local_model: "", local_models: [], language: "", api_base_url: "", api_key_last4: null, api_model: "whisper-1" }),
  ),
  http.get("*/api/admin/default-model", () =>
    HttpResponse.json({ provider_id: null, model_id: null }),
  ),
  http.get("*/api/models", () =>
    HttpResponse.json([
      { provider_id: 3, provider_name: "Faux LLM", model_id: "fake-echo", supports_vision: true, supports_video: false, supports_audio: false, context_length: null, detected: NONE },
      { provider_id: 3, provider_name: "Faux LLM", model_id: "fake-slow", supports_vision: false, supports_video: false, supports_audio: false, context_length: null, detected: NONE },
      { provider_id: 2, provider_name: "Qwen 35B", model_id: "Qwen3.6-35B-A3B", supports_vision: false, supports_video: false, supports_audio: false, context_length: null, detected: NONE },
    ]),
  ),
];

/** Administration > Modèles reads the model library: by default it mirrors /api/models (so a
 * test overriding the models also changes the library), grouped by provider. */
handlers.push(
  http.get("*/api/admin/models", async ({ request }) => {
    const models = (await (await fetch(new URL("/api/models", request.url))).json()) as {
      provider_id: number;
      provider_name: string;
      hidden?: boolean;
    }[];
    const providers = new Map<number, { id: number; name: string; type: string; enabled: boolean; error: null; models: unknown[] }>();
    for (const m of models) {
      const p = providers.get(m.provider_id) ?? { id: m.provider_id, name: m.provider_name, type: "openai_compatible", enabled: true, error: null, models: [] };
      p.models.push({ hidden: false, favorite: false, manual: false, ...m, visibility: m.hidden ? "hidden" : "all", roles: [], missing: false });
      providers.set(m.provider_id, p);
    }
    return HttpResponse.json([...providers.values()]);
  }),
);

export const server = setupServer(...handlers);

/** What the browser sends with each answer request, for the browser tools (step 32a); with
 * it, `checks: true` (step 36b: this browser checks the Mermaid diagrams). */
export const CLIENT = {
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  os: detectOs(navigator.userAgent),
};
