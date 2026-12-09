/** Address of the frame page (frontend/public/artifact-frame.html). */
export const FRAME_URL = "/artifact-frame.html";

/**
 * Policy of an artifact's document (step 35). Sent as a header with the frame page (backend:
 * llamatch/http_security.py, ARTIFACT_FRAME_CSP; development: artifactFrameHeaders.ts) and
 * repeated at the top of the document. Nothing leaves the frame: no connection, no outside
 * script, style, image or font, no form, no nested frame.
 */
export const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** Headers of the frame page: its own policy, and framing allowed by Llamatch only. */
export const FRAME_HEADERS: Record<string, string> = {
  "Content-Security-Policy": `${FRAME_CSP}; frame-ancestors 'self'`,
  "X-Frame-Options": "SAMEORIGIN",
  "Cache-Control": "no-cache",
};
