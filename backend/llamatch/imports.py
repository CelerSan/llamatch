"""Importing an exported conversation (JSON, versions 1 to 3) or workspace (ZIP, step 66).

What is imported is never trusted, and never half imported:
1. the whole file is read and checked first (ImportRefusedError: nothing was touched);
2. its files are written in a working folder;
3. everything is added in one database transaction, its files put in place just before the
   commit; any failure takes all of it back.

Nothing existing is ever replaced: conversations, messages, artifacts, personas and documents
get new identifiers, and what refers to them follows. A file cannot give itself rights either:
tools it says run without asking go back to the general rule."""

import json
import logging
import lzma
import os
import re
import secrets
import shutil
import tempfile
import zipfile
import zlib
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from pydantic import ValidationError
from sqlmodel import Session, select

from llamatch import document_settings
from llamatch.app_settings import video_frames
from llamatch.artifacts import MAX_CONTENT_CHARS, new_artifact_id
from llamatch.attachments import AttachmentError, decode, restored_attachment, uploads_dir
from llamatch.config import get_settings
from llamatch.document_settings import API, LOCAL, NONE, PROVIDER, DocumentSettings
from llamatch.documents import TEXT, documents_dir, workspace_documents
from llamatch.embedding_models import installed_models
from llamatch.embeddings import local_model
from llamatch.i18n import t
from llamatch.llm.catalog import can_use_model
from llamatch.models import (
    Artifact,
    ArtifactVersion,
    Attachment,
    Conversation,
    Document,
    EmbeddingServer,
    Message,
    MessageStatus,
    Persona,
    Provider,
    User,
    Workspace,
)
from llamatch.personas import avatars_dir, square_picture
from llamatch.tools.approval import AUTO_BY_DEFAULT, ToolMode
from llamatch.web_pages import PageError, clean_url
from llamatch.workspace_format import (
    MANIFEST,
    DocumentSearch,
    ExportedConversation,
    Manifest,
    ModelName,
)
from llamatch.workspaces import chosen_switches, set_allowed_tools, set_own_tool_modes, set_switches

logger = logging.getLogger(__name__)

SCHEMAS = Path(__file__).parent / "schemas"
VERSIONS = (1, 2, 3)
MAX_ENTRIES = 50_000  # files in an archive
UNPACKED_FACTOR = 5  # an archive may grow to 5 times the largest import
ARTIFACT_ID = re.compile(r"(?<![0-9A-Za-z_])art_[0-9a-z]{1,12}(?![0-9A-Za-z_])")
BROKEN_ARCHIVE = (zipfile.BadZipFile, zlib.error, lzma.LZMAError, NotImplementedError, EOFError)
WORK_PREFIX = ".llamatch-transfer-"  # left out of the backups (backup.py)


class ImportRefusedError(ValueError):
    """The file cannot be imported, and nothing was; the message is shown to the user."""


def invalid(where: str) -> ImportRefusedError:
    return ImportRefusedError(t("imports.invalid", where=where))


@dataclass
class Report:
    """What was imported."""

    workspace: Workspace
    created: bool = False  # the workspace itself is new
    conversation: Conversation | None = None  # when the file held only one
    conversations: int = 0
    messages: int = 0
    artifacts: int = 0
    attachments: int = 0
    personas: int = 0
    documents: int = 0
    warnings: list[str] = field(default_factory=list)
    new_documents: list[int] = field(default_factory=list)  # to be indexed


# --- working folder -------------------------------------------------------------------------


def work_folder() -> tempfile.TemporaryDirectory:
    """In the data folder: its files are then put in place by a simple renaming."""
    data = get_settings().data_dir
    data.mkdir(parents=True, exist_ok=True)
    return tempfile.TemporaryDirectory(prefix=WORK_PREFIX, dir=data)


def remove_old_work_folders() -> None:
    """Those of an import cut by a stop of Llamatch (at start)."""
    for path in get_settings().data_dir.glob(f"{WORK_PREFIX}*"):
        shutil.rmtree(path, ignore_errors=True)


class NewFiles:
    """Files written aside, then put in place all together, or taken back."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.waiting: list[tuple[Path, Path]] = []
        self.placed: list[Path] = []

    def add(self, target: Path, data: bytes) -> None:
        aside = self.folder / f"{len(self.waiting)}.new"
        aside.write_bytes(data)
        self.waiting.append((aside, target))

    def place(self) -> None:
        for aside, target in self.waiting:
            target.parent.mkdir(parents=True, exist_ok=True)
            self.placed.append(target)
            os.replace(aside, target)

    def take_back(self) -> None:
        for target in self.placed:
            target.unlink(missing_ok=True)


# --- reading a conversation -----------------------------------------------------------------

_NUMBER = {"type": "number"}
_TEXT = {"type": "string"}
_PROBLEMS = {
    "type": "array",
    "items": {
        "type": "object",
        "required": ["id", "version", "error"],
        "properties": {"id": _TEXT, "version": {"type": "integer"}, "error": _TEXT},
    },
}
# What the interface reads in the metadata of a message. Other fields are kept as they are.
METADATA = {
    "type": "object",
    "properties": {
        "error": _TEXT,
        "documents_error": _TEXT,
        "sources": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["n", "document_id", "name", "text"],
                "properties": {
                    "n": {"type": "integer"},
                    "document_id": _TEXT,
                    "name": _TEXT,
                    "text": _TEXT,
                    "heading": {"type": ["string", "null"]},
                    "url": {"type": ["string", "null"], "pattern": "^https?://"},
                    "page": {"type": ["integer", "null"]},
                    "start": {"type": "integer"},
                    "score": _NUMBER,
                },
            },
        },
        "truncated_files": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["name", "kept_tokens", "total_tokens"],
                "properties": {"name": _TEXT, "kept_tokens": _NUMBER, "total_tokens": _NUMBER},
            },
        },
        "autofix": _PROBLEMS,
        "artifact_problems": _PROBLEMS,
        "card_checks": {"type": "object", "additionalProperties": {"type": "array"}},
        "command": {
            "type": "object",
            "required": ["name", "instructions"],
            "properties": {"name": _TEXT, "instructions": _TEXT},
        },
        "persona": {
            "type": "object",
            "required": ["id", "name"],
            "properties": {"id": _TEXT, "name": _TEXT},
        },
    },
}


@cache
def _validator(version: int) -> Draft202012Validator:
    return Draft202012Validator(
        json.loads((SCHEMAS / f"export-v{version}.schema.json").read_text(encoding="utf-8"))
    )


_metadata_validator = Draft202012Validator(METADATA)


def _no_constant(name: str) -> None:
    raise ValueError(f"{name} is not JSON")


def read_json(data: bytes, where: str) -> Any:
    try:
        return json.loads(data.decode("utf-8-sig"), parse_constant=_no_constant)
    except (ValueError, RecursionError) as exc:
        raise ImportRefusedError(t("imports.not_json", name=where)) from exc


def _check(validator: Draft202012Validator, value: Any, where: str) -> None:
    error = next(validator.iter_errors(value), None)
    if error is not None:
        raise invalid(where + error.json_path.removeprefix("$"))


def date(value: str, where: str) -> datetime:
    try:
        found = datetime.fromisoformat(value)
        found = found if found.tzinfo else found.replace(tzinfo=UTC)
        return found.astimezone(UTC)
    except (ValueError, OverflowError) as exc:
        raise invalid(where) from exc


@dataclass
class ReadConversation:
    """A checked conversation, brought to the current version, with its files written aside."""

    data: dict[str, Any]
    files: list[tuple[int, Attachment]] = field(default_factory=list)  # (message of the file, …)
    settings: ExportedConversation | None = None  # from a workspace


def read_conversation(found: Any, where: str) -> dict[str, Any]:
    """Checks an export of any version and brings it to the current one. Raises
    ImportRefusedError."""
    version = found.get("llamatch_export_version") if isinstance(found, dict) else None
    if isinstance(version, int) and not isinstance(version, bool) and version > VERSIONS[-1]:
        raise ImportRefusedError(t("imports.too_recent"))
    if version not in VERSIONS or isinstance(version, bool | float):
        raise ImportRefusedError(t("imports.not_an_export", name=where))
    _check(_validator(version), found, where)
    # Versions 1 and 2 only lack the artifacts.
    data = {**found, "llamatch_export_version": VERSIONS[-1], "artifacts": []} | (
        {"artifacts": found["artifacts"]} if version >= 3 else {}
    )
    _check_tree(data, where)
    _check_artifacts(data, where)
    return data


def _check_tree(data: dict[str, Any], where: str) -> None:
    """Every message has its parent in the file, and going up always ends at a first message."""
    parents = {m["id"]: m["parent_id"] for m in data["messages"]}
    if len(parents) != len(data["messages"]):
        raise invalid(f"{where}.messages: id")
    leaf = data["conversation"]["current_leaf_id"]
    if leaf is not None and leaf not in parents:
        raise invalid(f"{where}.conversation.current_leaf_id")
    safe: set[int] = set()
    for start in parents:
        branch: set[int] = set()
        node: int | None = start
        while node is not None and node not in safe:
            if node in branch or node not in parents:
                raise invalid(f"{where}.messages: parent_id {node}")
            branch.add(node)
            node = parents[node]
        safe |= branch
    for field_name in ("created_at", "updated_at"):
        date(data["conversation"][field_name], f"{where}.conversation.{field_name}")
        for m in data["messages"]:
            date(m[field_name], f"{where}.messages: {field_name}")
    for m in data["messages"]:
        _check(_metadata_validator, m["metadata"], f"{where}.messages: metadata")


def _check_artifacts(data: dict[str, Any], where: str) -> None:
    messages = {m["id"] for m in data["messages"]}
    ids = [a["id"] for a in data["artifacts"]]
    if len(set(ids)) != len(ids):
        raise invalid(f"{where}.artifacts: id")
    for a in data["artifacts"]:
        place = f"{where}.artifacts: {a['id']}"
        if [v["number"] for v in a["versions"]] != list(range(1, len(a["versions"]) + 1)):
            raise invalid(place)
        for value in (a["created_at"], a["updated_at"], *(v["created_at"] for v in a["versions"])):
            date(value, place)
        for v in a["versions"]:
            wrong = v["message_id"] is not None and v["message_id"] not in messages
            if wrong or len(v["content"]) > MAX_CONTENT_CHARS:
                raise invalid(place)


# --- importing ------------------------------------------------------------------------------


class Importer:
    def __init__(self, db: Session, user: User, folder: Path) -> None:
        self.db = db
        self.user = user
        self.files = NewFiles(folder)
        self.frames = video_frames(db)
        self.providers: dict[str, list[Provider]] = {}
        for provider in db.exec(select(Provider).order_by(Provider.id)).all():
            self.providers.setdefault(provider.name, []).append(provider)
        self.missing_models: dict[str, None] = {}  # kept in order
        # Identifiers of the file -> new ones.
        self.personas: dict[str, Persona] = {}
        self.documents: dict[str, str] = {}
        self.artifact_ids: set[str] = set()

    def run(self, source: Path, destination: Workspace | None, default: Workspace) -> Report:
        """`destination`: where to import; None: a new workspace for an archive, `default` for a
        conversation."""
        try:
            with source.open("rb") as file:
                zipped = file.read(4) in (b"PK\x03\x04", b"PK\x05\x06")
            if zipped:
                add = self._read_archive(source, destination)
            else:
                add = self._read_single(source, destination or default)
            report = add()
            self.db.flush()
            self.files.place()
            self.db.commit()
        except BaseException as exc:
            self.db.rollback()
            self.files.take_back()
            if isinstance(exc, UnicodeError | RecursionError):  # half characters, endless nesting
                raise ImportRefusedError(t("imports.unreadable")) from exc
            raise
        if self.missing_models:
            names = ", ".join(list(self.missing_models)[:10])
            report.warnings.insert(0, t("imports.missing_models", names=names))
        return report

    # --- one conversation

    def _read_single(self, source: Path, workspace: Workspace) -> Callable[[], Report]:
        data = read_conversation(read_json(source.read_bytes(), t("imports.this_file")), "$")
        read = self._with_files(data)

        def add() -> Report:
            report = Report(workspace=workspace)
            report.conversation = self._add_conversation(read, workspace, report)
            return report

        return add

    def _with_files(
        self, data: dict[str, Any], settings: ExportedConversation | None = None
    ) -> ReadConversation:
        """Checks the attached files and writes them aside."""
        read = ReadConversation(data, settings=settings)
        transcripts = {
            (s.message_id, s.position): s.text for s in (settings.transcripts if settings else [])
        }
        for m in data["messages"]:
            for position, item in enumerate(m.get("attachments", [])):
                try:
                    attachment, files = restored_attachment(
                        self.user.id,
                        item["filename"],
                        decode(item["data_base64"]),
                        transcripts.get((m["id"], position)),
                        self.frames,
                    )
                except AttachmentError as exc:
                    raise ImportRefusedError(
                        t("imports.bad_attachment", name=item["filename"][:200], reason=str(exc))
                    ) from exc
                for name, content in files.items():
                    self.files.add(uploads_dir() / str(self.user.id) / name, content)
                attachment.created_at = date(m["created_at"], "")
                read.files.append((m["id"], attachment))
            m.pop("attachments", None)  # written: no longer needed in memory
        return read

    def _model(self, named: ModelName | None) -> tuple[int | None, str | None]:
        """(provider, model) here; no provider when this user has none of that name with it."""
        if named is None:
            return None, None
        for provider in self.providers.get(named.provider_name or "", []):
            if can_use_model(self.db, self.user, provider.id, named.model):
                return provider.id, named.model
        self.missing_models[named.model] = None
        return None, named.model

    def _add_conversation(
        self, read: ReadConversation, workspace: Workspace, report: Report
    ) -> Conversation:
        db, data, about = self.db, read.data, read.data["conversation"]
        conversation = Conversation(
            user_id=self.user.id,
            workspace_id=workspace.id,
            title=about["title"],
            created_at=date(about["created_at"], ""),
            updated_at=date(about["updated_at"], ""),
        )
        if (settings := read.settings) is not None:
            switches: dict[str, bool] = dict(settings.switches)
            persona = self.personas.get(settings.persona or "")
            conversation.persona_id = persona.id if persona else None
            conversation.reasoning_level = settings.reasoning_level
            conversation.title_is_auto = settings.title_is_auto
            conversation.pinned = settings.pinned
            last = settings.last_model
        else:
            switches = chosen_switches(workspace)
            answers = [m for m in data["messages"] if m["role"] == "assistant" and m["model"]]
            last = (
                ModelName.model_construct(
                    provider_name=answers[-1]["provider_name"], model=answers[-1]["model"][:300]
                )
                if answers
                else None
            )
        for name, on in switches.items():
            setattr(conversation, f"{name}_enabled", on)
        conversation.last_provider_id, conversation.last_model = self._model(last)
        db.add(conversation)
        db.flush()

        artifacts = {a["id"]: self._new_artifact_id() for a in data["artifacts"]}
        follow = self._follower(artifacts)
        messages: dict[int, Message] = {}
        for m in data["messages"]:
            named = (
                ModelName.model_construct(provider_name=m["provider_name"], model=m["model"][:300])
                if m["model"]
                else None
            )
            provider_id, model = self._model(named)
            interrupted = m["status"] == MessageStatus.STREAMING  # nobody writes it any more
            messages[m["id"]] = Message(
                conversation_id=conversation.id,
                role=m["role"],
                content=follow(m["content"]),
                reasoning=follow(m["reasoning"]),
                provider_id=provider_id,
                model=model,
                status=MessageStatus.INTERRUPTED if interrupted else m["status"],
                meta=self._metadata(m["metadata"], follow),
                created_at=date(m["created_at"], ""),
                updated_at=date(m["updated_at"], ""),
            )
        # Numbered in the order of the file, then linked: variants keep their order.
        db.add_all(messages.values())
        db.flush()
        for m in data["messages"]:
            if m["parent_id"] is not None:
                messages[m["id"]].parent_id = messages[m["parent_id"]].id
        if about["current_leaf_id"] is not None:
            conversation.current_leaf_id = messages[about["current_leaf_id"]].id
        for message_id, attachment in read.files:
            attachment.message_id = messages[message_id].id
            db.add(attachment)
        for a in data["artifacts"]:
            db.add(
                Artifact(
                    id=artifacts[a["id"]],
                    user_id=self.user.id,
                    conversation_id=conversation.id,
                    type=a["type"],
                    title=a["title"],
                    created_at=date(a["created_at"], ""),
                    updated_at=date(a["updated_at"], ""),
                )
            )
        db.flush()
        for a in data["artifacts"]:
            for v in a["versions"]:
                written_by = v["message_id"]
                db.add(
                    ArtifactVersion(
                        artifact_id=artifacts[a["id"]],
                        number=v["number"],
                        content=v["content"],
                        author=v["author"],
                        message_id=messages[written_by].id if written_by is not None else None,
                        incomplete=v.get("incomplete", False),
                        created_at=date(v["created_at"], ""),
                    )
                )
        db.flush()
        report.conversations += 1
        report.messages += len(messages)
        report.artifacts += len(artifacts)
        report.attachments += len(read.files)
        return conversation

    def _new_artifact_id(self) -> str:
        while (found := new_artifact_id(self.db)) in self.artifact_ids:
            pass
        self.artifact_ids.add(found)
        return found

    def _follower(self, artifacts: dict[str, str]) -> Callable[[Any], Any]:
        """Replaces the ids of the file's artifacts in any text, however deep it is."""

        def follow(value: Any) -> Any:
            if isinstance(value, str):
                if not artifacts or "art_" not in value:
                    return value
                return ARTIFACT_ID.sub(lambda m: artifacts.get(m[0], m[0]), value)
            if isinstance(value, list):
                return [follow(v) for v in value]
            if isinstance(value, dict):
                return {k: follow(v) for k, v in value.items()}
            return value

        return follow

    def _metadata(self, stored: dict[str, Any], follow: Callable[[Any], Any]) -> dict[str, Any]:
        meta = follow(stored)
        if (persona := meta.get("persona")) and persona["id"] in self.personas:
            meta["persona"] = {**persona, "id": self.personas[persona["id"]].public_id}
        if sources := meta.get("sources"):
            meta["sources"] = [
                {**s, "document_id": self.documents.get(s["document_id"], s["document_id"])}
                for s in sources
            ]
        return meta

    # --- a workspace

    def _read_archive(self, source: Path, destination: Workspace | None) -> Callable[[], Report]:
        try:
            with zipfile.ZipFile(source) as archive:
                _check_archive(archive)

                def content(name: str) -> bytes:
                    try:
                        return archive.read(name)
                    except KeyError as exc:
                        raise ImportRefusedError(t("imports.missing_file", name=name)) from exc

                manifest = _read_manifest(content)
                conversations = []
                for c in manifest.conversations:
                    found = read_conversation(read_json(content(c.file), c.file), c.file)
                    conversations.append(self._with_files(found, c))
                pictures = {}
                for p in manifest.personas:
                    if p.picture is not None:
                        try:
                            pictures[p.id] = square_picture(content(p.picture))
                        except AttachmentError as exc:
                            raise invalid(p.picture) from exc
                documents = self._read_documents(manifest, content, destination)
        except (*BROKEN_ARCHIVE, OSError, RuntimeError) as exc:  # RuntimeError: a password
            raise ImportRefusedError(t("imports.bad_archive")) from exc

        def add() -> Report:
            report = Report(workspace=destination, created=destination is None)
            if destination is None:
                name = manifest.workspace.name
                report.workspace = Workspace(
                    user_id=self.user.id,
                    name=t("imports.workspace_name", name=name)[:100],
                    icon=manifest.workspace.icon,
                    instructions=manifest.workspace.instructions or None,
                )
                self.db.add(report.workspace)
                self.db.flush()
            self._add_personas(manifest, pictures, report)
            if destination is None:
                self._set_up(report.workspace, manifest, report)
            for document in documents:
                document.workspace_id = report.workspace.id
                self.db.add(document)
            self.db.flush()
            report.documents = len(documents)
            report.new_documents = [d.id for d in documents]
            if skipped := len(manifest.documents) - len(documents):
                report.warnings.append(t("imports.duplicates", count=skipped))
            for read in conversations:
                self._add_conversation(read, report.workspace, report)
            return report

        return add

    def _read_documents(
        self, manifest: Manifest, content: Callable[[str], bytes], destination: Workspace | None
    ) -> list[Document]:
        """Waiting to be indexed again. One the destination already has is not added twice."""
        present = (
            {d.hash: d.public_id for d in workspace_documents(self.db, destination.id)}
            if destination is not None
            else {}
        )
        added = []
        for d in manifest.documents:
            if d.hash in present:
                self.documents[d.id] = present[d.hash]
                continue
            try:
                text = content(d.file).decode("utf-8")
                url = clean_url(d.url) if d.url is not None else None
            except (UnicodeError, PageError) as exc:
                raise invalid(d.file) from exc
            document = Document(
                user_id=self.user.id,
                workspace_id=0,  # known later
                storage_name=secrets.token_hex(16),
                url=url,
                chars=len(text),
                **d.model_dump(exclude={"id", "file", "url"}),
            )
            target = documents_dir() / str(self.user.id) / f"{document.storage_name}{TEXT}"
            self.files.add(target, text.encode())
            present[d.hash] = self.documents[d.id] = document.public_id
            added.append(document)
        return added

    def _add_personas(self, manifest: Manifest, pictures: dict[str, bytes], report: Report) -> None:
        """Offered in this workspace only: those of the user's other workspaces do not change."""
        for p in manifest.personas:
            provider_id, model = self._model(p.model)
            persona = Persona(
                user_id=self.user.id,
                workspace_id=report.workspace.id,
                provider_id=provider_id,
                model=model,
                tool_modes=self._safe_modes(p.tool_modes, report),
                **p.model_dump(exclude={"id", "picture", "model", "tool_modes"}),
            )
            if (picture := pictures.get(p.id)) is not None:
                persona.avatar = f"{secrets.token_hex(16)}.webp"
                self.files.add(avatars_dir() / persona.avatar, picture)
            self.db.add(persona)
            self.personas[p.id] = persona
        self.db.flush()
        report.personas = len(manifest.personas)

    def _safe_modes(self, modes: dict[str, ToolMode], report: Report) -> dict[str, Any]:
        """A file must not decide that a tool runs without asking."""
        kept = {
            name: mode.value
            for name, mode in modes.items()
            if mode != ToolMode.AUTO or name in AUTO_BY_DEFAULT
        }
        warning = t("imports.tools_ask_again")
        if len(kept) < len(modes) and warning not in report.warnings:
            report.warnings.append(warning)
        return kept

    def _set_up(self, workspace: Workspace, manifest: Manifest, report: Report) -> None:
        wanted = manifest.workspace
        workspace.default_provider_id, model = self._model(wanted.default_model)
        workspace.default_model = model if workspace.default_provider_id is not None else None
        persona = self.personas.get(wanted.default_persona or "")
        workspace.default_persona_id = persona.id if persona else None
        set_switches(workspace, dict(wanted.switches))
        set_allowed_tools(workspace, wanted.allowed_tools)
        modes = self._safe_modes(wanted.tool_modes, report)
        set_own_tool_modes(workspace, {name: ToolMode(mode) for name, mode in modes.items()})
        if wanted.document_search is not None:
            found = self._document_search(wanted.document_search)
            if found.engine != wanted.document_search.engine:
                report.warnings.append(t("imports.search_engine"))
            document_settings.save(workspace, found)
        self.db.add(workspace)
        self.db.flush()

    def _document_search(self, wanted: DocumentSearch) -> DocumentSettings:
        """The same way to compute the embeddings if it exists here, else the usual one."""
        common = wanted.model_dump(exclude={"engine", "source_name", "model"})
        if wanted.engine == NONE:
            return DocumentSettings(engine=NONE, **common)
        if wanted.engine == LOCAL and (wanted.model or local_model()) in installed_models():
            return DocumentSettings(engine=LOCAL, model=wanted.model, **common)
        if wanted.engine == PROVIDER and wanted.model:
            for provider in self.providers.get(wanted.source_name or "", []):
                if can_use_model(self.db, self.user, provider.id, wanted.model):
                    return DocumentSettings(
                        engine=PROVIDER, provider_id=provider.id, model=wanted.model, **common
                    )
        if wanted.engine == API:
            server = self.db.exec(
                select(EmbeddingServer).where(
                    EmbeddingServer.name == wanted.source_name,
                    EmbeddingServer.model == wanted.model,
                )
            ).first()
            if server is not None:
                return DocumentSettings(
                    engine=API, server_id=server.id, model=server.model, **common
                )
        return DocumentSettings(engine=LOCAL if local_model() else NONE, **common)


def _check_archive(archive: zipfile.ZipFile) -> None:
    """Its files are only read by name, never unpacked; one that names a place outside its
    folder is a trap, and the whole archive is refused. So is one that would fill the memory:
    zipfile never gives more than the size announced, which is counted here."""
    limit = get_settings().max_import_mb * 1024 * 1024
    entries = archive.infolist()
    names = [e.filename for e in entries]
    if len(entries) > MAX_ENTRIES or len(set(names)) != len(names):
        raise ImportRefusedError(t("imports.bad_archive"))
    for e in entries:
        # orig_filename: zipfile cuts the name at a null character.
        parts = re.split(r"[/\\]", e.orig_filename)
        link = (e.external_attr >> 16) & 0o170000 == 0o120000
        if ".." in parts or not parts[0] or ":" in parts[0] or "\0" in e.orig_filename or link:
            raise ImportRefusedError(t("imports.trapped", name=e.filename[:200]))
    total = sum(e.file_size for e in entries)
    if total > limit * UNPACKED_FACTOR or any(e.file_size > limit for e in entries):
        raise ImportRefusedError(t("imports.too_big_unpacked"))


def _read_manifest(content: Callable[[str], bytes]) -> Manifest:
    found = read_json(content(MANIFEST), MANIFEST)
    version = found.get("llamatch_workspace_version") if isinstance(found, dict) else None
    if isinstance(version, int) and version > 1:
        raise ImportRefusedError(t("imports.too_recent"))
    if version is None:
        raise ImportRefusedError(t("imports.not_an_export", name=MANIFEST))
    try:
        manifest = Manifest.model_validate_json(json.dumps(found))
    except ValidationError as exc:
        where = ".".join(str(part) for part in exc.errors()[0]["loc"])
        raise invalid(f"{MANIFEST}: {where}") from exc
    for ids in ([p.id for p in manifest.personas], [d.id for d in manifest.documents]):
        if len(set(ids)) != len(ids):
            raise invalid(f"{MANIFEST}: id")
    return manifest


def import_file(
    db: Session, user: User, source: Path, destination: Workspace | None, default: Workspace
) -> Report:
    """Imports `source` for this user. Raises ImportRefusedError; nothing is then changed."""
    return Importer(db, user, source.parent).run(source, destination, default)
