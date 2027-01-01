# Llamatch — production image (step 31): the backend also serves the built frontend, on one
# address (http://localhost:3000 by default). Built with `make prod-up` (see compose.yml).
# Development images stay in backend/Dockerfile and frontend/Dockerfile.

# --- 1. The frontend, built once (no Node in the final image) -------------------------
FROM node:22-trixie-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# Language files (step 33e): ../locales seen from /build, as in development.
COPY locales/ /locales/
RUN npm run build


# --- 2. The application ----------------------------------------------------------------
FROM python:3.12-slim-trixie AS prod

COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /bin/

# Runs as the owner of ./data-prod on the host, so the files stay theirs (never root).
ARG UID=1000
ARG GID=1000
RUN groupadd --gid "${GID}" app \
    && useradd --uid "${UID}" --gid "${GID}" --create-home app \
    && mkdir -p /opt/venv /app /opt/whisper /opt/embeddings /data \
    && chown app:app /opt/venv /app /opt/whisper /opt/embeddings /data

# HF_HUB_OFFLINE: nothing is downloaded at run time. LLAMATCH_API_DOCS=false: no API
# documentation (/docs, /openapi.json) in production — a development tool. LLAMATCH_HTTPS and
# LLAMATCH_COOKIE_SECURE: HTTPS by default, with a self-signed certificate created at first
# start in the data folder unless one is given (see backend/llamatch/tls.py); set
# LLAMATCH_HTTPS=false only behind a reverse proxy doing HTTPS.
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_LINK_MODE=copy \
    UV_CACHE_DIR=/tmp/uv-cache \
    PATH=/opt/venv/bin:$PATH \
    PYTHONPATH=/app \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HUB_OFFLINE=1 \
    LLAMATCH_WHISPER_DIR=/opt/whisper \
    LLAMATCH_EMBEDDINGS_DIR=/opt/embeddings \
    LLAMATCH_STATIC_DIR=/app/static \
    LLAMATCH_API_DOCS=false \
    LLAMATCH_DATA_DIR=/data \
    LLAMATCH_PORT=3000 \
    LLAMATCH_HTTPS=true \
    LLAMATCH_COOKIE_SECURE=true

USER app
WORKDIR /app

# Libraries first (cached while only the code changes). No development tools (pytest, ruff…).
COPY --chown=app:app backend/pyproject.toml backend/uv.lock ./
# Whisper model for local speech-to-text: tiny, base, small (default), medium, large-v3… or
# "none" (then faster-whisper is not installed either). Downloaded here, never at run time.
ARG WHISPER_MODEL=small
# Embedding model to search the documents (step 45): multilingual-e5-small (default, ≈ 490 MB),
# multilingual-e5-base, multilingual-e5-large… or "none" (an API is then needed). Same rule.
ARG EMBEDDING_MODEL=multilingual-e5-small
RUN set -e; extras=""; \
    if [ "${WHISPER_MODEL}" != "none" ]; then extras="${extras} --extra whisper"; fi; \
    if [ "${EMBEDDING_MODEL}" != "none" ]; then extras="${extras} --extra embeddings"; fi; \
    uv sync --frozen --no-install-project --no-dev ${extras}; \
    export HF_HUB_OFFLINE=0 HF_HOME=/tmp/hf; \
    if [ "${WHISPER_MODEL}" != "none" ]; then \
        python -c "import sys; from faster_whisper import download_model; download_model(sys.argv[1], output_dir='/opt/whisper/' + sys.argv[1])" "${WHISPER_MODEL}"; \
    fi; \
    if [ "${EMBEDDING_MODEL}" != "none" ]; then \
        python -c "import sys; from huggingface_hub import snapshot_download; snapshot_download('intfloat/' + sys.argv[1], local_dir='/opt/embeddings/' + sys.argv[1], allow_patterns=['onnx/model.onnx*', 'config.json', 'tokenizer*.json', 'special_tokens_map.json'])" "${EMBEDDING_MODEL}"; \
        rm -rf "/opt/embeddings/${EMBEDDING_MODEL}/.cache"; \
    fi; \
    rm -rf /tmp/hf /tmp/uv-cache

COPY --chown=app:app backend/alembic.ini ./
COPY --chown=app:app backend/alembic ./alembic
COPY --chown=app:app backend/llamatch ./llamatch
# Language files (step 33e), read by the backend at /locales (as in development).
COPY --chown=app:app locales/ /locales/
COPY --from=frontend --chown=app:app /build/dist ./static

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["python", "-m", "llamatch.healthcheck"]
CMD ["python", "-m", "llamatch"]
