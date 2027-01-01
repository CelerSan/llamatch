"""Passages of the documents and their vectors (step 45), in LanceDB: plain files in
data/vectors/, no server. One table per embedding model, since the vectors of two models cannot
be compared.

Documents and workspaces are named by their public id, never used twice (SQLite may give the
number of a deleted row again)."""

import hashlib
import logging
import re
import threading
import warnings
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

from llamatch.config import get_settings
from llamatch.passages import Passage

logger = logging.getLogger(__name__)

PUBLIC_ID = re.compile(r"[A-Za-z0-9]{1,40}")
_lock = threading.RLock()  # one reader or writer at a time (see _tidy)
_databases: dict[Path, Any] = {}


@dataclass(frozen=True)
class StoredPassage:
    document: str  # public id
    position: int  # 0 for the first passage of the document
    text: str
    start: int
    page: int | None
    heading: str


@dataclass(frozen=True)
class Candidate:
    passage: StoredPassage
    similarity: float  # cosine, 1 for the same direction


def vectors_dir() -> Path:
    return get_settings().data_dir / "vectors"


def _database(create: bool = False) -> Any | None:
    folder = vectors_dir()
    if not create and not folder.is_dir():
        return None
    import lancedb  # imported here: slow to load, and only needed with documents

    with _lock:
        if folder not in _databases:
            folder.mkdir(parents=True, exist_ok=True)
            _databases[folder] = lancedb.connect(folder)
        return _databases[folder]


def _table_names(database: Any) -> list[str]:
    return [name for name in database.list_tables().tables if name.startswith("passages_")]


def table_name(model_key: str, dimensions: int) -> str:
    return f"passages_{hashlib.sha256(model_key.encode()).hexdigest()[:16]}_{dimensions}"


def _quoted(public_id: str) -> str:
    if not PUBLIC_ID.fullmatch(public_id):  # written into a filter
        raise ValueError("invalid public id")
    return f"'{public_id}'"


def _new_table(database: Any, name: str, dimensions: int) -> Any:
    import pyarrow as pa
    from lancedb.index import FTS

    table = database.create_table(
        name,
        schema=pa.schema(
            [
                pa.field("workspace", pa.string()),
                pa.field("document", pa.string()),
                pa.field("position", pa.int32()),
                pa.field("start", pa.int64()),
                pa.field("page", pa.int32()),
                pa.field("heading", pa.string()),
                pa.field("text", pa.string()),
                pa.field("vector", pa.list_(pa.float32(), dimensions)),
            ]
        ),
    )
    # Words without their accents, in any language: no stemming, no list of words to skip.
    words = FTS(stem=False, remove_stop_words=False, ascii_folding=True)
    table.create_index("text", config=words)
    return table


def replace_document(
    model_key: str,
    workspace: str,
    document: str,
    passages: list[Passage],
    vectors: list[list[float]],
) -> None:
    """Stores the passages of a document in place of all its previous ones."""
    with _lock:
        delete_documents([document])
        if not passages:
            return
        database = _database(create=True)
        name = table_name(model_key, len(vectors[0]))
        if name in _table_names(database):
            table = database.open_table(name)
        else:
            table = _new_table(database, name, len(vectors[0]))
        table.add(
            [
                {
                    "workspace": workspace,
                    "document": document,
                    "position": position,
                    "start": passage.start,
                    "page": passage.page,
                    "heading": passage.heading,
                    "text": passage.text,
                    "vector": vector,
                }
                for position, (passage, vector) in enumerate(zip(passages, vectors, strict=True))
            ]
        )
        _tidy(table)


def delete_documents(documents: list[str]) -> None:
    """Also erased from the disk, not only hidden."""
    database = _database()
    if database is None or not documents:
        return
    with _lock:
        where = f"document IN ({', '.join(_quoted(d) for d in documents)})"
        for name in _table_names(database):
            table = database.open_table(name)
            if table.count_rows(where) == 0:
                continue
            table.delete(where)
            if table.count_rows() == 0:
                database.drop_table(name)
            else:
                _tidy(table)


def _tidy(table: Any) -> None:
    """Merges the little files and erases the previous versions, which hold deleted texts."""
    with warnings.catch_warnings():  # nobody else reads meanwhile: see _lock
        warnings.simplefilter("ignore", UserWarning)
        table.optimize(cleanup_older_than=timedelta(0), delete_unverified=True)


def stored_documents() -> set[str]:
    """Every document that has passages, whatever the model."""
    database = _database()
    found: set[str] = set()
    with _lock:
        for name in _table_names(database) if database is not None else []:
            column = database.open_table(name).search().select(["document"]).limit(None).to_arrow()
            found.update(column["document"].to_pylist())
    return found


def document_passages(document: str) -> list[StoredPassage]:
    """The passages of a document, in order."""
    database = _database()
    rows: list[dict] = []
    with _lock:
        for name in _table_names(database) if database is not None else []:
            table = database.open_table(name)
            rows += table.search().where(f"document = {_quoted(document)}").limit(None).to_list()
    return sorted((_stored(row) for row in rows), key=lambda p: p.position)


def search(
    model_key: str, workspace: str, vector: list[float], question: str, limit: int
) -> list[Candidate]:
    """The passages of this workspace closest to `vector`, and those holding the words of
    `question`, each one once (step 46)."""
    database = _database()
    name = table_name(model_key, len(vector))
    where = f"workspace = {_quoted(workspace)}"
    found: dict[tuple[str, int], Candidate] = {}
    with _lock:
        if database is None or name not in _table_names(database):
            return []
        table = database.open_table(name)
        rows = table.search(vector).distance_type("cosine").where(where).limit(limit).to_list()
        words = " ".join(re.findall(r"\w+", question))
        if words:
            rows += table.search(words, query_type="fts").where(where).limit(limit).to_list()
    for row in rows:
        passage = _stored(row)
        similarity = sum(a * b for a, b in zip(vector, row["vector"], strict=True))
        found.setdefault((passage.document, passage.position), Candidate(passage, similarity))
    return list(found.values())


def _stored(row: dict) -> StoredPassage:
    names = ("document", "position", "text", "start", "page", "heading")
    return StoredPassage(**{name: row[name] for name in names})
