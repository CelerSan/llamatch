/** Address of the frame page (frontend/public/artifact-frame.html). */
export const FRAME_URL = "/artifact-frame.html";

const BASE = [
  "default-src 'none'",
  "SCRIPT",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
];

const policy = (script: string) => BASE.map((rule) => (rule === "SCRIPT" ? script : rule)).join("; ");

/**
 * Policy written at the top of every artifact's document (steps 35-36): inline scripts and
 * styles only; no connection, no outside script, style, image or font, no form, no nested
 * frame. A policy set this way can only add restrictions: the artifact cannot loosen it.
 */
export const FRAME_CSP = policy("script-src 'unsafe-inline'");

/** Vega-Lite charts only: Vega compiles a chart's expressions into functions, which needs
 * 'unsafe-eval'. It gives the frame no new power (still no network, no access to Llamatch);
 * every other document keeps FRAME_CSP, which forbids it. */
export const VEGA_CSP = policy("script-src 'unsafe-inline' 'unsafe-eval'");

/** Headers of the frame page: the widest of the two policies above (each document then
 * narrows it), and framing allowed by Llamatch only. Same text as the backend's
 * llamatch/http_security.py (ARTIFACT_FRAME_CSP). */
export const FRAME_HEADERS: Record<string, string> = {
  "Content-Security-Policy": `${VEGA_CSP}; frame-ancestors 'self'`,
  "X-Frame-Options": "SAMEORIGIN",
  "Cache-Control": "no-cache",
};
