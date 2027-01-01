"""Documents of a workspace (step 44): files, folders and web pages whose text all its
conversations can use. Once read, the text is cut into passages whose vectors go to the vector
database (step 45: passages.py, embeddings.py, vector_store.py).

Files in data/documents/<user_id>/: "<storage name>.src" (the uploaded file, only until it has
been read) and "<storage name>.txt" (its text). They are read in the background, a few at a
time, by DocumentWorker; those still waiting when Llamatch stops are read at the next start."""

import asyncio
import contextvars
import hashlib
import logging
import secrets
from contextlib import aclosing
from pathlib import Path

import httpx
from sqlalchemy import Engine
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from llamatch import vector_store
from llamatch.config import get_settings
from llamatch.crypto import SecretBox
from llamatch.document_settings import DocumentSettings, make_embedder
from llamatch.document_settings import load as load_settings
from llamatch.embeddings import BATCH, Embedder, EmbeddingError
from llamatch.extraction import ExtractionError, extract
from llamatch.extraction.documents import DOCX, PDF, PPTX
from llamatch.i18n import t
from llamatch.models import Document, DocumentStatus, Workspace, utc_now
from llamatch.passages import split_text
from llamatch.web_pages import PageError, fetch_page

logger = logging.getLogger(__name__)

READ_AT_ONCE = 2  # documents read at the same time
SOURCE, TEXT = ".src", ".txt"


class DuplicateDocumentError(ValueError):
    """The workspace already has this file or page (message shown to the user)."""


def documents_dir() -> Path:
    return get_settings().data_dir / "documents"


def file_of(document: Document, suffix: str) -> Path:
    return documents_dir() / str(document.user_id) / f"{document.storage_name}{suffix}"


def text_of(document: Document) -> str | None:
    """Its text, or None when it was never read."""
    try:
        return file_of(document, TEXT).read_text(encoding="utf-8")
    except OSError:
        return None


def workspace_documents(db: Session, workspace_id: int) -> list[Document]:
    """Newest first."""
    query = select(Document).where(Document.workspace_id == workspace_id)
    return list(db.exec(query.order_by(col(Document.id).desc())).all())


def find_document(db: Session, user_id: int, public_id: str) -> Document | None:
    return db.exec(
        select(Document).where(Document.public_id == public_id, Document.user_id == user_id)
    ).first()


def add_document(
    db: Session,
    workspace: Workspace,
    name: str,
    *,
    data: bytes | None = None,
    path: str | None = None,
    url: str | None = None,
) -> Document:
    """Records a file (`data`) or a web page (`url`), to be read by the worker. One that could
    not be read is replaced; else DuplicateDocumentError."""
    digest = hashlib.sha256(data if data is not None else f"url:{url}".encode()).hexdigest()
    same = db.exec(
        select(Document).where(Document.workspace_id == workspace.id, Document.hash == digest)
    ).first()
    if same is not None:
        if same.status != DocumentStatus.ERROR:
            raise DuplicateDocumentError(t("documents.duplicate", name=same.name))
        delete_document(db, same)
    document = Document(
        user_id=workspace.user_id,
        workspace_id=workspace.id,
        name=name,
        path=path,
        url=url,
        size=len(data or b""),
        hash=digest,
        storage_name=secrets.token_hex(16),
    )
    if data is not None:
        source = file_of(document, SOURCE)
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_bytes(data)
    db.add(document)
    try:
        db.commit()
    except IntegrityError as exc:  # the same file sent twice at the same moment
        db.rollback()
        remove_files(document)
        raise DuplicateDocumentError(t("documents.duplicate", name=name)) from exc
    db.refresh(document)
    return document


def remove_files(document: Document) -> None:
    for suffix in (SOURCE, TEXT):
        file_of(document, suffix).unlink(missing_ok=True)


def delete_document(db: Session, document: Document) -> None:
    public_id = document.public_id
    db.delete(document)
    db.commit()
    remove_files(document)
    vector_store.delete_documents([public_id])


def remove_unused_documents(db: Session) -> int:
    """Deletes the files and passages no document refers to (workspace or account deleted)."""
    known = set(db.exec(select(Document.public_id)).all())
    vector_store.delete_documents(sorted(vector_store.stored_documents() - known))
    root = documents_dir()
    if not root.is_dir():
        return 0
    used = set(db.exec(select(Document.user_id, Document.storage_name)).all())
    removed = 0
    for folder in root.iterdir():
        if not folder.is_dir() or not folder.name.isdigit():
            continue
        for path in folder.iterdir():
            if path.is_file() and (int(folder.name), path.name.split(".")[0]) not in used:
                path.unlink()
                removed += 1
        if not any(folder.iterdir()):
            folder.rmdir()
    if removed:
        logger.info("Removed %s unused document file(s)", removed)
    return removed


def mark_for_indexing(db: Session, workspace: Workspace) -> list[int]:
    """After a change of settings: its documents wait to be indexed again. Returns their ids,
    to be given to the worker."""
    waiting = [d for d in workspace_documents(db, workspace.id) if d.chars]
    for document in waiting:
        document.status = DocumentStatus.PENDING
        document.passages = document.indexed = 0
        document.error = None
        db.add(document)
    db.commit()
    return [d.id for d in reversed(waiting)]


class DocumentWorker:
    """Reads and indexes the waiting documents in the background (one per application)."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.transport = transport  # for web pages; None: the network
        self.model_transport: httpx.AsyncBaseTransport | None = None  # for embeddings
        self.engine: Engine | None = None
        self.box: SecretBox | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._tasks: set[asyncio.Task] = set()
        self._slots = asyncio.Semaphore(READ_AT_ONCE)
        self._busy: dict[int, asyncio.Lock] = {}

    def start(
        self,
        engine: Engine,
        box: SecretBox,
        model_transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        """Also takes back the documents left waiting when Llamatch stopped, and those indexed
        in another way than their workspace asks (a new image with another model…)."""
        self.engine, self.box, self.model_transport = engine, box, model_transport
        self._loop = asyncio.get_running_loop()
        with Session(engine) as db:
            query = select(Document, Workspace).where(Document.workspace_id == Workspace.id)
            for document, workspace in db.exec(query.order_by(col(Document.id))).all():
                key = load_settings(workspace).index_key
                outdated = key is not None and document.index_key != key
                if document.status == DocumentStatus.PENDING or (
                    document.status == DocumentStatus.DONE and outdated
                ):
                    self.submit(document.id)

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

    def submit(self, document_id: int, refresh: bool = False) -> None:
        """Can be called from any thread. The task keeps the language of the request, so its
        error messages are written in it. `refresh`: a web page is downloaded again."""

        def begin() -> None:
            task = self._loop.create_task(self._run(document_id, refresh), context=context)
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)

        context = contextvars.copy_context()
        try:
            here = asyncio.get_running_loop() is self._loop
        except RuntimeError:
            here = False
        if here:
            begin()
        else:
            self._loop.call_soon_threadsafe(begin)

    async def idle(self) -> None:
        """Waits until everything submitted is done (tests)."""
        while self._tasks:
            await asyncio.gather(*self._tasks, return_exceptions=True)
            # A task that has just ended leaves the list at the next turn of the loop, and
            # gather() gives no turn when all of them have ended.
            await asyncio.sleep(0)

    async def _run(self, document_id: int, refresh: bool) -> None:
        lock = self._busy.setdefault(document_id, asyncio.Lock())
        async with lock, self._slots:  # never the same document twice at once
            document = self._current(document_id)
            if document is None:
                return
            error: str | None = None
            try:
                changed = False
                has_text = file_of(document, TEXT).is_file()
                if file_of(document, SOURCE).is_file() or (
                    document.url is not None and (refresh or not has_text)
                ):
                    try:
                        document = self._save(document, **await self._read(document))
                        changed = True
                    except (ExtractionError, PageError) as exc:
                        error = str(exc)
                        if not has_text:
                            raise
                        # A page that cannot be refreshed keeps its previous text.
                if document is not None:
                    document = await self._index(document, changed)
            except (ExtractionError, PageError, EmbeddingError) as exc:
                self._save(document, status=DocumentStatus.ERROR, error=str(exc))
            except Exception:
                logger.exception("Document %s could not be read", document_id)
                self._save(document, status=DocumentStatus.ERROR, error=t("documents.read_failed"))
            else:
                self._save(document, status=DocumentStatus.DONE, error=error)
            if document is not None:
                file_of(document, SOURCE).unlink(missing_ok=True)

    def _current(self, document_id: int) -> Document | None:
        """The document as it is now, None once deleted."""
        with Session(self.engine) as db:
            document = db.get(Document, document_id)
            if document is not None:
                db.expunge(document)
            return document

    def _save(self, document: Document | None, **changes) -> Document | None:
        """Changes it; None, and nothing left of it, when it was deleted meanwhile."""
        if document is None:
            return None
        with Session(self.engine) as db:
            current = db.get(Document, document.id)
            if current is None or current.public_id != document.public_id:
                remove_files(document)
                vector_store.delete_documents([document.public_id])
                return None
            for field, value in changes.items():
                setattr(current, field, value)
            db.add(current)
            db.commit()
            db.refresh(current)
            db.expunge(current)
            return current

    async def _read(self, document: Document) -> dict:
        """Reads it and writes its text; returns the fields to change."""
        if document.url is not None:
            page = await fetch_page(document.url, self.transport)
            text = page.text
            found = {"name": page.title, "mime_type": page.mime_type, "size": page.size}
        else:
            data = await asyncio.to_thread(file_of(document, SOURCE).read_bytes)
            extracted = await asyncio.to_thread(extract, data, document.name)
            if extracted is None:
                raise ExtractionError(t("documents.not_supported"))
            text, found = extracted.text.strip(), {"mime_type": extracted.mime_type}
            if not text:
                raise ExtractionError(t("documents.no_text"))
        target = file_of(document, TEXT)
        target.parent.mkdir(parents=True, exist_ok=True)
        # Written aside then renamed: never half a text.
        partial = target.with_suffix(".tmp")
        partial.write_text(text, encoding="utf-8")
        partial.replace(target)
        return {**found, "chars": len(text), "updated_at": utc_now()}

    def _embedder(self, document: Document) -> tuple[DocumentSettings, Embedder]:
        with Session(self.engine) as db:
            settings = load_settings(db.get(Workspace, document.workspace_id))
            embedder = make_embedder(db, document.user_id, settings, self.box, self.model_transport)
            return settings, embedder

    async def _index(self, document: Document, changed: bool) -> Document | None:
        """Cuts the text and stores its passages with their vectors, as the workspace asks.
        `changed`: the text is new."""
        while True:
            settings, embedder = self._embedder(document)
            async with aclosing(embedder):
                key = settings.index_key
                if key == document.index_key and not changed:
                    return self._save(document, indexed=document.passages)
                passages = []
                if key is not None:
                    text = await asyncio.to_thread(text_of, document) or ""
                    passages = await asyncio.to_thread(
                        split_text,
                        text,
                        settings.chunk_size,
                        settings.chunk_overlap,
                        markdown=document.mime_type in ("text/markdown", "text/html", DOCX),
                        pages=document.mime_type in (PDF, PPTX),
                    )
                # From here on, what is stored no longer matches: indexed again after a failure.
                document = self._save(document, passages=len(passages), indexed=0, index_key=None)
                vectors: list[list[float]] = []
                for first in range(0, len(passages), BATCH):
                    if document is None:
                        return None
                    batch = passages[first : first + BATCH]
                    # The titles say what the passage is about.
                    texts = [f"{p.heading}\n{p.text}" if p.heading else p.text for p in batch]
                    vectors += await embedder.passages(texts)
                    document = self._save(document, indexed=len(vectors))
                if document is None:
                    return None
            with Session(self.engine) as db:
                workspace = db.get(Workspace, document.workspace_id)
                same = workspace is not None and load_settings(workspace).index_key == key
                name = workspace.public_id if workspace else ""
            if not same:  # the settings changed meanwhile
                changed = True
                document = self._current(document.id)
                if document is None:
                    return None
                continue
            await asyncio.to_thread(
                vector_store.replace_document,
                embedder.key,
                name,
                document.public_id,
                passages,
                vectors,
            )
            return self._save(document, index_key=key)
