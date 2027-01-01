"""Documents of the logged-in user's workspaces (step 44). Another user's document or
workspace always answers 404."""

from contextlib import aclosing
from dataclasses import asdict
from datetime import datetime
from typing import Annotated, Literal

import anyio
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, model_validator
from sqlmodel import col, select

from llamatch import document_settings
from llamatch.api.providers import Box, Catalog
from llamatch.api.workspaces import OwnWorkspace
from llamatch.attachments import AttachmentError, check_size, clean_filename, decode
from llamatch.auth import CurrentUser, SessionDep
from llamatch.document_search import MAX_QUESTION, Found, search_documents
from llamatch.document_settings import DocumentSettings, make_embedder
from llamatch.documents import (
    DocumentWorker,
    DuplicateDocumentError,
    add_document,
    delete_document,
    find_document,
    mark_for_indexing,
    text_of,
    workspace_documents,
)
from llamatch.embedding_models import installed_models
from llamatch.embeddings import EmbeddingError, local_model
from llamatch.i18n import t
from llamatch.models import Document, DocumentStatus, EmbeddingServer
from llamatch.passages import MAX_SIZE, MIN_SIZE
from llamatch.web_pages import PageError, clean_url, name_from

workspace_router = APIRouter(prefix="/workspaces/{workspace_id}/documents", tags=["documents"])
router = APIRouter(prefix="/documents", tags=["documents"])

PREVIEW_CHARS = 200_000  # longest text shown at once


def get_worker(request: Request) -> DocumentWorker:
    return request.app.state.documents


Worker = Annotated[DocumentWorker, Depends(get_worker)]


class DocumentUpload(BaseModel):
    """The file as base64 (or a data URL). `path`: its place in an imported folder."""

    filename: str
    data_base64: str
    path: str | None = Field(default=None, max_length=1000)


class PageAdd(BaseModel):
    url: str


class DocumentView(BaseModel):
    id: str  # the public id, never the internal number
    name: str
    path: str | None
    url: str | None  # web pages only
    mime_type: str | None
    size: int
    status: DocumentStatus
    error: str | None  # with status "done": why its last refresh failed
    chars: int
    passages: int  # it is cut into (step 45); 0 when the workspace does not index
    indexed: int  # those done so far
    created_at: datetime
    updated_at: datetime


class DocumentText(BaseModel):
    text: str
    truncated: bool  # only a part of it is given
    start: int  # where this part begins in the whole text


def view(d: Document) -> DocumentView:
    fields = {name: getattr(d, name) for name in DocumentView.model_fields if name != "id"}
    return DocumentView(id=d.public_id, **fields)


class IndexSettings(BaseModel):
    """Who computes the embeddings, and how the texts are cut (characters)."""

    engine: Literal["local", "provider", "api", "none"]
    provider_id: int | None = None
    server_id: int | None = None
    model: str | None = Field(default=None, max_length=300)
    chunk_size: int = Field(ge=MIN_SIZE, le=MAX_SIZE)
    chunk_overlap: int = Field(ge=0)
    results: int = Field(default=6, ge=1, le=20)
    min_score: float = Field(default=0.25, ge=0, le=1)
    use: Literal["auto", "tool"] = "auto"  # in conversations (step 48)

    @model_validator(mode="after")
    def _check(self) -> "IndexSettings":
        if self.chunk_overlap > self.chunk_size // 2:
            raise ValueError(t("embeddings.overlap_too_big"))
        if self.engine == "provider" and (self.provider_id is None or not self.model):
            raise ValueError(t("embeddings.choose_model"))
        if self.engine == "api" and self.server_id is None:
            raise ValueError(t("embeddings.choose_model"))
        return self


class ServerChoice(BaseModel):
    """A server of Administration > Embeddings; its address is for administrators only."""

    id: int
    name: str
    model: str


class IndexSettingsView(IndexSettings):
    local_model: str | None  # the one put in the image, if any
    local_models: list[str]  # those an administrator added
    servers: list[ServerChoice]


def settings_view(db: SessionDep, settings: DocumentSettings) -> IndexSettingsView:
    default = local_model()
    servers = db.exec(select(EmbeddingServer).order_by(col(EmbeddingServer.name))).all()
    return IndexSettingsView(
        **asdict(settings),
        local_model=default,
        local_models=[name for name in installed_models() if name != default],
        servers=[ServerChoice(id=s.id, name=s.name, model=s.model) for s in servers],
    )


class SearchQuery(BaseModel):
    question: str = Field(min_length=1, max_length=MAX_QUESTION)


class FoundPassage(BaseModel):
    document_id: str
    name: str
    url: str | None
    page: int | None
    heading: str
    text: str
    start: int  # its place in the text of the document
    score: float  # 0 to 1


def found_view(found: Found) -> FoundPassage:
    document, passage = found.document, found.passage
    return FoundPassage(
        document_id=document.public_id,
        name=document.name,
        url=document.url,
        page=passage.page,
        heading=passage.heading,
        text=passage.text,
        start=passage.start,
        score=found.score,
    )


def get_own_document(document_id: str, user: CurrentUser, db: SessionDep) -> Document:
    document = find_document(db, user.id, document_id)
    if document is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("documents.not_found"))
    return document


OwnDocument = Annotated[Document, Depends(get_own_document)]


@workspace_router.get("")
def list_documents(workspace: OwnWorkspace, db: SessionDep) -> list[DocumentView]:
    """Newest first."""
    return [view(d) for d in workspace_documents(db, workspace.id)]


@workspace_router.post("", status_code=status.HTTP_201_CREATED)
async def upload_document(
    payload: DocumentUpload, workspace: OwnWorkspace, db: SessionDep, worker: Worker
) -> DocumentView:
    """Saves the file, then reads it in the background: its status goes from "pending" to
    "done", or "error". 409 when the workspace already has this very content."""
    try:
        data = decode(payload.data_base64)
        check_size(data)
        document = await anyio.to_thread.run_sync(
            lambda: add_document(
                db, workspace, clean_filename(payload.filename), data=data, path=payload.path
            )
        )
    except AttachmentError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    except DuplicateDocumentError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    worker.submit(document.id)
    return view(document)


@workspace_router.post("/page", status_code=status.HTTP_201_CREATED)
async def add_page(
    payload: PageAdd, workspace: OwnWorkspace, db: SessionDep, worker: Worker
) -> DocumentView:
    """Adds a web page, downloaded in the background."""
    try:
        url = clean_url(payload.url)
        document = add_document(db, workspace, name_from(url), url=url)
    except PageError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    except DuplicateDocumentError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    worker.submit(document.id)
    return view(document)


@workspace_router.get("/settings")
def read_index_settings(workspace: OwnWorkspace, db: SessionDep) -> IndexSettingsView:
    return settings_view(db, document_settings.load(workspace))


@workspace_router.put("/settings")
async def change_index_settings(
    payload: IndexSettings,
    workspace: OwnWorkspace,
    db: SessionDep,
    box: Box,
    catalog: Catalog,
    worker: Worker,
) -> IndexSettingsView:
    """Tries the embedding model first (422 with the reason if it does not work). When the model
    or the cutting changes, every document of the workspace is indexed again."""
    before = document_settings.load(workspace)
    model = payload.model if payload.engine in ("local", "provider") else None
    if payload.engine == "local":
        if (model or local_model()) not in installed_models():
            some = bool(installed_models())
            reason = "embeddings.not_here" if some else "embeddings.no_local_model"
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t(reason))
        model = None if model == local_model() else model
    elif payload.engine == "api":
        server = db.get(EmbeddingServer, payload.server_id)
        if server is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, t("embeddings.provider_unavailable")
            )
        model = server.model
    settings = DocumentSettings(
        **payload.model_dump(exclude={"provider_id", "server_id", "model"}),
        provider_id=payload.provider_id if payload.engine == "provider" else None,
        server_id=payload.server_id if payload.engine == "api" else None,
        model=model,
    )
    if settings.index_key != before.index_key and settings.index_key is not None:
        try:
            embedder = make_embedder(db, workspace.user_id, settings, box, catalog.transport)
            async with aclosing(embedder):
                await embedder.query("test")
        except EmbeddingError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    document_settings.save(workspace, settings)
    db.add(workspace)
    db.commit()
    if settings.index_key != before.index_key:
        for document_id in mark_for_indexing(db, workspace):
            worker.submit(document_id)
    return settings_view(db, settings)


@workspace_router.post("/search")
async def search(
    payload: SearchQuery, workspace: OwnWorkspace, db: SessionDep, box: Box, catalog: Catalog
) -> list[FoundPassage]:
    """The passages closest to a question, best first (step 46)."""
    try:
        found = await search_documents(db, workspace, payload.question, box, catalog.transport)
    except EmbeddingError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    return [found_view(f) for f in found]


@router.get("/{document_id}")
def read_document(document: OwnDocument) -> DocumentView:
    return view(document)


@router.get("/{document_id}/text")
def read_text(document: OwnDocument, around: Annotated[int, Query(ge=0)] = 0) -> DocumentText:
    """`around`: a place that must be in the part given (a passage found by the search)."""
    text = text_of(document)
    if text is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("documents.not_read_yet"))
    start = max(0, min(around - PREVIEW_CHARS // 2, len(text) - PREVIEW_CHARS))
    return DocumentText(
        text=text[start : start + PREVIEW_CHARS],
        truncated=len(text) > PREVIEW_CHARS,
        start=start,
    )


@router.post("/{document_id}/refresh")
async def refresh_page(document: OwnDocument, db: SessionDep, worker: Worker) -> DocumentView:
    """Downloads a web page again; its previous text is kept if that fails."""
    if document.url is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("documents.only_pages"))
    if document.status != DocumentStatus.PENDING:
        document.status = DocumentStatus.PENDING
        db.add(document)
        db.commit()
        db.refresh(document)
        worker.submit(document.id, refresh=True)
    return view(document)


@router.post("/{document_id}/retry")
async def retry_indexing(document: OwnDocument, db: SessionDep, worker: Worker) -> DocumentView:
    """After an embedding server that did not answer: indexes a document already read."""
    if not document.chars:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("documents.not_read_yet"))
    if document.status == DocumentStatus.ERROR:
        document.status, document.error = DocumentStatus.PENDING, None
        db.add(document)
        db.commit()
        db.refresh(document)
        worker.submit(document.id)
    return view(document)


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_document(document: OwnDocument, db: SessionDep) -> None:
    delete_document(db, document)
