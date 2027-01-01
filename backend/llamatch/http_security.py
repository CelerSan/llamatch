"""HTTP protections of every response and request (step 33b).

- SecurityHeadersMiddleware: security headers on every response — Content-Security-Policy
  (only Llamatch's own files run; no outside image, script or connection), no framing by
  another site, no MIME sniffing, no referrer, HSTS when the request came over HTTPS.
- BodySizeLimitMiddleware: refuses (413) a request body that is too big before it is read
  into memory: 64 KiB on the routes open without a session (login, registration, setup),
  the largest import on /api/import, the largest attachment (in base64) plus 1 MiB
  elsewhere."""

import json
import math

from fastapi import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from llamatch.config import get_settings
from llamatch.i18n import t

# 'unsafe-inline' for styles only: formulas (KaTeX) and components set style attributes.
# img-src: Llamatch's files, and data:/blob: for previews; never an outside address (an image
# written by a model must not send the conversation elsewhere, see markdown/Markdown.tsx).
CONTENT_SECURITY_POLICY = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)

# The artifact frame page (step 35, frontend/public/artifact-frame.html): its own policy — the
# artifact's inline scripts and styles run, nothing else is loaded and nothing goes out — and
# framing by Llamatch only. 'unsafe-eval' is for Vega-Lite charts (step 36): every other
# document narrows this policy again (a policy at the top of the document, without it).
# Same text as frontend/src/artifacts/frameCsp.ts (VEGA_CSP).
ARTIFACT_FRAME_PATH = "artifact-frame.html"
ARTIFACT_FRAME_CSP = "; ".join(
    [
        "default-src 'none'",
        "script-src 'unsafe-inline' 'unsafe-eval'",
        "style-src 'unsafe-inline'",
        "img-src data: blob:",
        "font-src data:",
        "media-src data: blob:",
        "connect-src 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
    ]
)
# Browser features Llamatch never uses. The microphone (dictation, step 65) is for Llamatch's own
# pages only: never for artifacts, and the browser still asks the user.
NO_DEVICE = "camera=(), geolocation=(), payment=(), usb=()"
ARTIFACT_FRAME_HEADERS = {
    "content-security-policy": f"{ARTIFACT_FRAME_CSP}; frame-ancestors 'self'",
    "x-frame-options": "SAMEORIGIN",
    "permissions-policy": f"{NO_DEVICE}, microphone=()",
}

HEADERS = {
    "content-security-policy": CONTENT_SECURITY_POLICY,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "permissions-policy": f"{NO_DEVICE}, microphone=(self)",
    "cross-origin-opener-policy": "same-origin",
}
HSTS = ("strict-transport-security", "max-age=31536000")


class SecurityHeadersMiddleware:
    """Adds HEADERS to every HTTP response (a header the route already set is kept)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        extra = dict(HEADERS)
        if scope.get("scheme") == "https":
            extra[HSTS[0]] = HSTS[1]

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {name.decode("latin-1").lower() for name, _ in headers}
                for name, value in extra.items():
                    if name not in present:
                        headers.append((name.encode("latin-1"), value.encode("latin-1")))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


# Routes reachable without a session: small bodies only.
PUBLIC_PREFIXES = ("/api/auth/", "/api/setup")
PUBLIC_LIMIT = 64 * 1024
IMPORT_PATH = "/api/import"  # exported conversations and workspaces (step 66)


def body_limit(path: str) -> int | None:
    """Largest body accepted for `path` (bytes), None: no limit (not an API route)."""
    if not path.startswith("/api/"):
        return None
    if path.startswith(PUBLIC_PREFIXES):
        return PUBLIC_LIMIT
    if path == IMPORT_PATH:  # the file itself, written to the disk as it comes
        return get_settings().max_import_mb * 1024 * 1024
    upload = get_settings().max_upload_mb * 1024 * 1024
    return math.ceil(upload * 4 / 3) + 1024 * 1024  # base64 grows the file by a third


class _TooBig(HTTPException):
    """Raised while the body is read. An HTTPException, so that FastAPI answers 413 itself
    (any other error while reading a body becomes its own 400)."""

    def __init__(self) -> None:
        super().__init__(413, t("common.request_too_large"))


class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        limit = body_limit(scope["path"]) if scope["type"] == "http" else None
        if limit is None:
            await self.app(scope, receive, send)
            return
        headers = dict(scope["headers"])
        declared = headers.get(b"content-length")
        if declared is not None and declared.isdigit() and int(declared) > limit:
            await _refuse(send)
            return

        received = 0
        started = False

        async def counting_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _TooBig
            return message

        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, counting_receive, tracking_send)
        except _TooBig:
            if not started:
                await _refuse(send)


async def _refuse(send: Send) -> None:
    body = json.dumps({"detail": t("common.request_too_large")}, ensure_ascii=False).encode()
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})
