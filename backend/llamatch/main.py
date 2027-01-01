"""FastAPI application entry point. Every API route lives under /api.

Routes are mounted on two routers:
- `public_api`: reachable without a session (health, setup, login) — keep this list short;
- `protected_api`: everything else; a valid session is required (401 otherwise).
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, Request
from sqlmodel import Session
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from llamatch import __version__
from llamatch.api import admin as admin_api
from llamatch.api import artifacts as artifacts_api
from llamatch.api import attachments as attachments_api
from llamatch.api import auth as auth_api
from llamatch.api import chat as chat_api
from llamatch.api import commands as commands_api
from llamatch.api import conversations as conversations_api
from llamatch.api import documents as documents_api
from llamatch.api import embeddings as embeddings_api
from llamatch.api import imports as imports_api
from llamatch.api import mcp as mcp_api
from llamatch.api import model_settings as model_settings_api
from llamatch.api import models as models_api
from llamatch.api import personas as personas_api
from llamatch.api import preferences as preferences_api
from llamatch.api import providers as providers_api
from llamatch.api import search as search_api
from llamatch.api import setup as setup_api
from llamatch.api import stt as stt_api
from llamatch.api import tools as tools_api
from llamatch.api import transcription as transcription_api
from llamatch.api import tts as tts_api
from llamatch.api import workspaces as workspaces_api
from llamatch.artifact_checks import ChecksBroker
from llamatch.attachments import remove_unused_files
from llamatch.auth import LoginRateLimiter, OriginCheckMiddleware, current_session
from llamatch.config import get_settings
from llamatch.crypto import SecretBox, load_or_create_key
from llamatch.db import check_database, make_engine, run_migrations
from llamatch.docs import install_docs
from llamatch.documents import DocumentWorker, remove_unused_documents
from llamatch.embedding_models import ModelDownloads
from llamatch.frontend import install_frontend
from llamatch.http_security import BodySizeLimitMiddleware, SecurityHeadersMiddleware
from llamatch.i18n import LanguageMiddleware
from llamatch.imports import remove_old_work_folders
from llamatch.llm.catalog import ModelCatalog
from llamatch.logging_config import setup_logging
from llamatch.personas import remove_unused_avatars
from llamatch.tls import trusted_proxies
from llamatch.tools.approval import ApprovalBroker

logger = logging.getLogger("llamatch")

public_api = APIRouter(prefix="/api")
protected_api = APIRouter(prefix="/api", dependencies=[Depends(current_session)])


@public_api.get("/health")
def health(request: Request) -> dict[str, str]:
    """Liveness check, including the database."""
    db_status = "ok" if check_database(request.app.state.engine) else "error"
    return {"status": "ok", "version": __version__, "db": db_status}


public_api.include_router(setup_api.public_router)
public_api.include_router(auth_api.public_router)
protected_api.include_router(auth_api.router)
protected_api.include_router(admin_api.router)
protected_api.include_router(providers_api.router)
protected_api.include_router(models_api.router)
protected_api.include_router(models_api.admin_router)
protected_api.include_router(workspaces_api.router)
protected_api.include_router(documents_api.workspace_router)
protected_api.include_router(documents_api.router)
protected_api.include_router(personas_api.router)
protected_api.include_router(commands_api.router)
protected_api.include_router(conversations_api.router)
protected_api.include_router(search_api.router)
protected_api.include_router(chat_api.router)
protected_api.include_router(chat_api.messages_router)
protected_api.include_router(model_settings_api.admin_router)
protected_api.include_router(model_settings_api.router)
protected_api.include_router(preferences_api.router)
protected_api.include_router(attachments_api.router)
protected_api.include_router(tts_api.router)
protected_api.include_router(tts_api.admin_router)
protected_api.include_router(transcription_api.admin_router)
protected_api.include_router(stt_api.router)
protected_api.include_router(imports_api.router)
protected_api.include_router(embeddings_api.router)
protected_api.include_router(transcription_api.video_router)
protected_api.include_router(tools_api.router)
protected_api.include_router(tools_api.catalog_router)
protected_api.include_router(tools_api.admin_router)
protected_api.include_router(mcp_api.router)
protected_api.include_router(mcp_api.admin_router)
protected_api.include_router(artifacts_api.conversation_router)
protected_api.include_router(artifacts_api.router)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    engine = make_engine(settings.database_url)
    run_migrations(engine)
    app.state.engine = engine
    app.state.secret_box = SecretBox(load_or_create_key(settings.data_dir))
    with Session(engine) as db:
        remove_unused_files(db)  # images of deleted conversations or accounts
        remove_unused_avatars(db)
        remove_unused_documents(db)
        remove_old_work_folders()
        # No account yet: the code that the first-run setup asks for (step 33b), in the log.
        app.state.setup_code = setup_api.prepare_setup_code(db)
    app.state.embedding_downloads.clean()
    app.state.documents.start(engine, app.state.secret_box, app.state.model_catalog.transport)
    logger.info("Llamatch backend %s ready (data: %s)", __version__, settings.data_dir)
    try:
        yield
    finally:
        await app.state.embedding_downloads.stop()
        await app.state.documents.stop()
        engine.dispose()


def create_app() -> FastAPI:
    settings = get_settings()
    setup_logging(settings.log_level)
    # docs_url/redoc_url disabled: the default pages load their files from a CDN. Our own
    # /docs page and /openapi.json exist only when api_docs is on (development).
    app = FastAPI(
        title="Llamatch",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url="/openapi.json" if settings.api_docs else None,
    )
    if settings.api_docs:
        install_docs(app)
    app.state.login_limiter = LoginRateLimiter()
    # Shared model-list cache; tests replace its transport to reach the in-memory fake LLM.
    app.state.model_catalog = ModelCatalog()
    app.state.approvals = ApprovalBroker()  # tool calls waiting for the user (step 32b)
    app.state.embedding_downloads = ModelDownloads()
    app.state.documents = DocumentWorker()  # files and web pages being read (step 44)
    app.state.artifact_checks = ChecksBroker()  # Mermaid checked by the browser (step 36b)
    app.add_middleware(OriginCheckMiddleware)
    # Step 33b: bodies too big refused before being read; security headers on every
    # response (inside ProxyHeadersMiddleware, so that HSTS sees the browser's https).
    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)
    # Step 33e: the language of each request (Accept-Language), around everything that may
    # write a message (refusals of the middlewares above included).
    app.add_middleware(LanguageMiddleware)
    # The dev server (Vite) or a reverse proxy relays the browser's address (X-Forwarded-For)
    # and scheme (X-Forwarded-Proto). Believed only from LLAMATCH_TRUSTED_PROXIES (this
    # machine by default), so remote clients cannot fake their address.
    app.add_middleware(ProxyHeadersMiddleware, trusted_hosts=trusted_proxies(settings))
    app.include_router(public_api)
    app.include_router(protected_api)
    # Last: the built frontend answers every other address (production image only).
    install_frontend(app, settings.static_dir)
    return app


app = create_app()
