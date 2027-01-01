# Backend image. Build targets: `dev` (code mounted as a volume, auto-reload).
# The production target is added at step 31.

# Swagger UI files for the /docs page, served by Llamatch itself (no CDN, rule 9).
FROM node:22-trixie-slim AS swagger-ui
ARG SWAGGER_UI_VERSION=5.35.0
WORKDIR /tmp/swagger
RUN npm pack --silent "swagger-ui-dist@${SWAGGER_UI_VERSION}" \
    && tar -xzf "swagger-ui-dist-${SWAGGER_UI_VERSION}.tgz" \
    && mkdir /out \
    && cp package/swagger-ui.css package/swagger-ui-bundle.js package/favicon-32x32.png /out/


FROM python:3.12-slim-trixie AS base

COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /uvx /bin/
COPY --from=swagger-ui /out /opt/swagger-ui

# Run as the developer's user so files written in mounted folders belong to them, not root.
ARG UID=1000
ARG GID=1000
RUN groupadd --gid "${GID}" app \
    && useradd --uid "${UID}" --gid "${GID}" --create-home app \
    && mkdir -p /opt/venv /app /opt/whisper /opt/embeddings \
    && chown app:app /opt/venv /app /opt/whisper /opt/embeddings

ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_LINK_MODE=copy \
    UV_CACHE_DIR=/tmp/uv-cache \
    PATH=/opt/venv/bin:$PATH \
    PYTHONPATH=/app \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    # Speech-to-text models are put in the image at build time: never downloaded while running.
    HF_HUB_OFFLINE=1 \
    LLAMATCH_WHISPER_DIR=/opt/whisper \
    LLAMATCH_EMBEDDINGS_DIR=/opt/embeddings

USER app
WORKDIR /app

COPY --chown=app:app pyproject.toml uv.lock ./


FROM base AS dev

# Whisper model for local speech-to-text (step 29d): tiny, base, small (default), medium,
# large-v3… or "none" for none (faster-whisper is then not installed either; transcription
# can still use an OpenAI-compatible API). Downloaded here, at build time only.
ARG WHISPER_MODEL=small
# Embedding model to search the documents (step 45): multilingual-e5-small (default, ≈ 490 MB),
# multilingual-e5-base, multilingual-e5-large… or "none" (an API is then needed). Same rule.
ARG EMBEDDING_MODEL=multilingual-e5-small
RUN set -e; extras=""; \
    if [ "${WHISPER_MODEL}" != "none" ]; then extras="${extras} --extra whisper"; fi; \
    if [ "${EMBEDDING_MODEL}" != "none" ]; then extras="${extras} --extra embeddings"; fi; \
    uv sync --frozen --no-install-project ${extras}; \
    export HF_HUB_OFFLINE=0 HF_HOME=/tmp/hf; \
    if [ "${WHISPER_MODEL}" != "none" ]; then \
        python -c "import sys; from faster_whisper import download_model; download_model(sys.argv[1], output_dir='/opt/whisper/' + sys.argv[1])" "${WHISPER_MODEL}"; \
    fi; \
    if [ "${EMBEDDING_MODEL}" != "none" ]; then \
        python -c "import sys; from huggingface_hub import snapshot_download; snapshot_download('intfloat/' + sys.argv[1], local_dir='/opt/embeddings/' + sys.argv[1], allow_patterns=['onnx/model.onnx*', 'config.json', 'tokenizer*.json', 'special_tokens_map.json'])" "${EMBEDDING_MODEL}"; \
        rm -rf "/opt/embeddings/${EMBEDDING_MODEL}/.cache"; \
    fi; \
    rm -rf /tmp/hf /tmp/uv-cache

EXPOSE 8100
CMD ["python", "-m", "llamatch", "--reload"]
