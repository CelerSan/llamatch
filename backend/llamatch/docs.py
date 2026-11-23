"""API documentation page (/docs) served with local Swagger UI files: no CDN (rule 9).

The files are copied into the image at build time (see backend/Dockerfile)."""

import os

from fastapi import FastAPI
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from llamatch.http_security import CONTENT_SECURITY_POLICY

SWAGGER_DIR = os.environ.get("LLAMATCH_SWAGGER_DIR", "/opt/swagger-ui")
STATIC_PREFIX = "/docs/static"


DOCS_CSP = CONTENT_SECURITY_POLICY.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")


def install_docs(app: FastAPI) -> None:
    app.mount(
        STATIC_PREFIX, StaticFiles(directory=SWAGGER_DIR, check_dir=False), name="docs-static"
    )

    @app.get("/docs", include_in_schema=False)
    def swagger_ui() -> HTMLResponse:
        page = get_swagger_ui_html(
            openapi_url=app.openapi_url or "/openapi.json",
            title="Llamatch — API",
            swagger_js_url=f"{STATIC_PREFIX}/swagger-ui-bundle.js",
            swagger_css_url=f"{STATIC_PREFIX}/swagger-ui.css",
            swagger_favicon_url=f"{STATIC_PREFIX}/favicon-32x32.png",
        )
        # The page starts Swagger UI with an inline script: its own policy (step 33b), still
        # without any outside address. Development only (off in production).
        page.headers["content-security-policy"] = DOCS_CSP
        return page
