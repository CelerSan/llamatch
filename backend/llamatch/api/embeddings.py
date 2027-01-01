"""Administration > Embeddings (administrators only): the models that turn documents into
vectors, on this machine or by a server. Each workspace then chooses one of them.

- GET    /api/admin/embeddings: models of the list, and servers.
- POST   /api/admin/embeddings/models/{name}/download: starts it; DELETE: stops it.
- DELETE /api/admin/embeddings/models/{name}: removes a model added here.
- POST, PATCH, DELETE /api/admin/embeddings/servers: any server with an OpenAI-compatible
  POST /v1/embeddings. Tried before it is saved. Its key is encrypted and never returned."""

from contextlib import aclosing
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlmodel import Session, col, func, select

from llamatch import audit, document_settings, net_guard
from llamatch.api.providers import Box, Catalog, check_base_url, check_name
from llamatch.auth import AdminUser, SessionDep, require_admin
from llamatch.document_settings import API, LOCAL, server_embedder
from llamatch.embedding_models import (
    HUB,
    ModelDownloads,
    ModelError,
    can_run,
    catalog,
    included_models,
    installed_models,
    remove,
)
from llamatch.embeddings import EmbeddingError, forget_model
from llamatch.i18n import t
from llamatch.models import EmbeddingServer, Workspace

router = APIRouter(
    prefix="/admin/embeddings", tags=["admin"], dependencies=[Depends(require_admin)]
)


def _downloads(request: Request) -> ModelDownloads:
    return request.app.state.embedding_downloads


Downloads = Annotated[ModelDownloads, Depends(_downloads)]


class ModelView(BaseModel):
    name: str
    size: int | None  # bytes; None: a model of the image that is not in the list
    languages: str | None  # "multi" or "en"
    license: str | None
    page: str | None  # its page on Hugging Face
    installed: bool
    included: bool  # in the image: cannot be removed
    downloading: bool
    progress: float  # 0 to 1
    error: str | None  # why its last download failed
    workspaces: int  # that use it


class ServerView(BaseModel):
    id: int
    name: str
    base_url: str
    model: str
    api_key_last4: str | None
    workspaces: int


class EmbeddingsView(BaseModel):
    can_run: bool  # false: this image has no local engine (EMBEDDING_MODEL=none)
    models: list[ModelView]
    servers: list[ServerView]


def _model_name(value: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError(t("embeddings.choose_model"))
    return value


class ServerCreate(BaseModel):
    name: str
    base_url: str
    model: str = Field(max_length=300)
    api_key: str | None = None

    _name = field_validator("name")(check_name)
    _url = field_validator("base_url")(check_base_url)
    _model = field_validator("model")(_model_name)


class ServerUpdate(BaseModel):
    """api_key omitted: unchanged; "": removed. The model cannot change: the vectors already
    computed would no longer match (another server is added instead)."""

    name: str
    base_url: str
    api_key: str | None = None

    _name = field_validator("name")(check_name)
    _url = field_validator("base_url")(check_base_url)


def _use(db: Session) -> tuple[dict[str, int], dict[int, int]]:
    """How many workspaces use each local model, and each server."""
    models: dict[str, int] = {}
    servers: dict[int, int] = {}
    for workspace in db.exec(select(Workspace)).all():
        settings = document_settings.load(workspace)
        if settings.engine == LOCAL and (name := settings.local_name):
            models[name] = models.get(name, 0) + 1
        elif settings.engine == API and settings.server_id is not None:
            servers[settings.server_id] = servers.get(settings.server_id, 0) + 1
    return models, servers


@router.get("")
def read(db: SessionDep, downloads: Downloads) -> EmbeddingsView:
    used, used_servers = _use(db)
    included, installed = included_models(), installed_models()
    models = []
    for name in [*(n for n in installed if n not in catalog()), *catalog()]:
        known, item = catalog().get(name), downloads.items.get(name)
        models.append(
            ModelView(
                name=name,
                size=known.size if known else None,
                languages=known.languages if known else None,
                license=known.license if known else None,
                page=f"{HUB}/{known.repo}" if known else None,
                installed=name in installed,
                included=name in included,
                downloading=bool(item and item.running),
                progress=item.done / item.total if item else 0,
                error=item.error if item else None,
                workspaces=used.get(name, 0),
            )
        )
    servers = db.exec(select(EmbeddingServer).order_by(col(EmbeddingServer.name))).all()
    return EmbeddingsView(
        can_run=can_run(),
        models=models,
        servers=[_server_view(s, used_servers.get(s.id, 0)) for s in servers],
    )


def _server_view(server: EmbeddingServer, workspaces: int = 0) -> ServerView:
    return ServerView(
        id=server.id,
        name=server.name,
        base_url=server.base_url,
        model=server.model,
        api_key_last4=server.api_key_last4 if server.api_key_encrypted else None,
        workspaces=workspaces,
    )


@router.post("/models/{name}/download", status_code=status.HTTP_202_ACCEPTED)
async def download(name: str, admin: AdminUser, db: SessionDep, downloads: Downloads) -> None:
    try:
        downloads.start(name)
    except ModelError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    audit.record(db, "embeddings.model_downloaded", actor=admin, details={"model": name})


@router.delete("/models/{name}/download", status_code=status.HTTP_204_NO_CONTENT)
async def stop_download(name: str, downloads: Downloads) -> None:
    await downloads.cancel(name)


@router.delete("/models/{name}", status_code=status.HTTP_204_NO_CONTENT)
def remove_model(name: str, admin: AdminUser, db: SessionDep) -> None:
    if count := _use(db)[0].get(name, 0):
        raise HTTPException(status.HTTP_409_CONFLICT, t("embeddings.in_use", count=count))
    try:
        remove(name)
    except ModelError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    forget_model(name)
    audit.record(db, "embeddings.model_removed", actor=admin, details={"model": name})


def _get_server(server_id: int, db: SessionDep) -> EmbeddingServer:
    server = db.get(EmbeddingServer, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("embeddings.server_not_found"))
    return server


Target = Annotated[EmbeddingServer, Depends(_get_server)]


def _unique_name(db: Session, name: str, but: int | None = None) -> None:
    query = select(EmbeddingServer.id).where(func.lower(EmbeddingServer.name) == name.lower())
    if any(found != but for found in db.exec(query).all()):
        raise HTTPException(status.HTTP_409_CONFLICT, t("providers.name_taken"))


def _set_key(server: EmbeddingServer, key: str | None, box: Box) -> None:
    key = (key or "").strip()
    server.api_key_encrypted = box.encrypt(key) if key else None
    server.api_key_last4 = key[-4:] if key else None


async def _try(server: EmbeddingServer, box: Box, models: Catalog) -> None:
    """Asks it one vector: 422 with the reason when it does not work."""
    try:
        async with aclosing(server_embedder(server, box, models.transport)) as embedder:
            await embedder.query("test")
    except EmbeddingError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc


@router.post("/servers", status_code=status.HTTP_201_CREATED)
async def add_server(
    payload: ServerCreate, admin: AdminUser, db: SessionDep, box: Box, models: Catalog
) -> ServerView:
    _unique_name(db, payload.name)
    server = EmbeddingServer(name=payload.name, base_url=payload.base_url, model=payload.model)
    _set_key(server, payload.api_key, box)
    await _try(server, box, models)
    db.add(server)
    db.commit()
    db.refresh(server)
    audit.record(db, "embeddings.server_added", actor=admin, details={"server": server.name})
    return _server_view(server)


@router.patch("/servers/{server_id}")
async def change_server(
    payload: ServerUpdate,
    server: Target,
    admin: AdminUser,
    db: SessionDep,
    box: Box,
    models: Catalog,
) -> ServerView:
    _unique_name(db, payload.name, but=server.id)
    keep_key = "api_key" not in payload.model_fields_set
    if (
        keep_key
        and server.api_key_encrypted
        and net_guard.keeps_secret_elsewhere(server.base_url, payload.base_url)
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("addresses.new_server_needs_key")
        )
    server.name, server.base_url = payload.name, payload.base_url
    if not keep_key:
        _set_key(server, payload.api_key, box)
    with db.no_autoflush:
        await _try(server, box, models)
    db.add(server)
    db.commit()
    db.refresh(server)
    audit.record(db, "embeddings.server_changed", actor=admin, details={"server": server.name})
    return _server_view(server, _use(db)[1].get(server.id, 0))


@router.delete("/servers/{server_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_server(server: Target, admin: AdminUser, db: SessionDep) -> None:
    if count := _use(db)[1].get(server.id, 0):
        raise HTTPException(status.HTTP_409_CONFLICT, t("embeddings.in_use", count=count))
    name = server.name
    db.delete(server)
    db.commit()
    audit.record(db, "embeddings.server_removed", actor=admin, details={"server": name})
