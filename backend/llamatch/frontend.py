"""Serving the built frontend (production image, step 31): one address for everything.

When LLAMATCH_STATIC_DIR points to the output of `vite build`, every GET that is not an API
route is answered from it: an existing file as is (the hashed files of assets/ cached for a
year), anything else with index.html, so that the React application handles its own
addresses (/c/12, /admin/models…). Paths under /api never get index.html: an unknown API
route stays a JSON 404. Pages asked at 127.0.0.1 or [::1] move to localhost."""

from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.responses import FileResponse, RedirectResponse

from llamatch.http_security import ARTIFACT_FRAME_HEADERS, ARTIFACT_FRAME_PATH

# Browsers keep cookies per host name: being logged in on https://localhost:3000 does not log
# in on https://127.0.0.1:3000. Pages asked by IP address of this machine move to localhost
# (step 9 note; the API, e.g. the health check, is not concerned).
LOOPBACK = {"127.0.0.1", "::1"}

IMMUTABLE = {"Cache-Control": "public, max-age=31536000, immutable"}
NO_CACHE = {"Cache-Control": "no-cache"}


def install_frontend(app: FastAPI, directory: Path | None) -> bool:
    """Adds the catch-all route if `directory` holds a built frontend. Returns whether it did."""
    if directory is None or not (directory / "index.html").is_file():
        return False
    root = directory.resolve()
    index = root / "index.html"

    @app.get("/{path:path}", include_in_schema=False, response_model=None)
    def frontend(path: str, request: Request) -> FileResponse | RedirectResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")
        if request.url.hostname in LOOPBACK:
            port = request.url.port
            target = request.url.replace(netloc=f"localhost:{port}" if port else "localhost")
            return RedirectResponse(str(target), status_code=status.HTTP_307_TEMPORARY_REDIRECT)
        if path:
            candidate = (root / path).resolve()
            # Never outside the folder (../), never a folder.
            if candidate.is_relative_to(root) and candidate.is_file():
                if path == ARTIFACT_FRAME_PATH:  # its own policy (step 35)
                    return FileResponse(candidate, headers={**NO_CACHE, **ARTIFACT_FRAME_HEADERS})
                cached = path.startswith("assets/")
                return FileResponse(candidate, headers=IMMUTABLE if cached else NO_CACHE)
        return FileResponse(index, headers=NO_CACHE)

    return True
