"""Exporting a whole workspace as a ZIP archive (step 66, format in workspace_format.py): its
conversations, the personas that answer in them, its documents and its settings. Only names of
providers and servers leave: never a key nor an address."""

import json
import zipfile
from datetime import UTC, datetime
from pathlib import Path

from sqlmodel import Session, col, select

from llamatch import document_settings
from llamatch.attachments import attachments_of, file_path, is_audio, is_video, text_of
from llamatch.conversations import get_messages
from llamatch.document_settings import API, PROVIDER
from llamatch.documents import text_of as document_text
from llamatch.documents import workspace_documents
from llamatch.export import export_json
from llamatch.i18n import t
from llamatch.models import (
    Conversation,
    DocumentStatus,
    EmbeddingServer,
    Persona,
    Provider,
    Workspace,
)
from llamatch.personas import avatar_path, default_persona
from llamatch.tools.approval import read_allowed, read_modes
from llamatch.workspace_format import (
    CONVERSATION_SWITCHES,
    MANIFEST,
    DocumentSearch,
    ExportedConversation,
    ExportedDocument,
    ExportedPersona,
    Manifest,
    ModelName,
    Transcript,
    WorkspaceSettings,
)
from llamatch.workspaces import allowed_tools, chosen_switches, own_tool_modes


class NotReadyError(ValueError):
    """The workspace cannot be exported now (message shown to the user)."""


def utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def write_workspace(
    db: Session, workspace: Workspace, target: Path, now: datetime | None = None
) -> None:
    """Writes the archive at `target`. Raises NotReadyError while a document is being read."""
    found = workspace_documents(db, workspace.id)[::-1]  # oldest first
    texts = {d.id: document_text(d) for d in found}
    if any(d.status == DocumentStatus.PENDING and texts[d.id] is None for d in found):
        raise NotReadyError(t("workspaces.documents_being_read"))
    conversations = db.exec(
        select(Conversation)
        .where(Conversation.workspace_id == workspace.id)
        .order_by(col(Conversation.id))
    ).all()
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        manifest = Manifest(
            exported_at=now or datetime.now(UTC),
            workspace=_settings(db, workspace),
            personas=_personas(db, workspace, conversations, archive),
            conversations=[
                _conversation(db, c, f"conversations/{n:04d}.json", archive, now)
                for n, c in enumerate(conversations, start=1)
            ],
            documents=[],
        )
        for number, d in enumerate(found, start=1):
            if (text := texts[d.id]) is None:  # never read: there is nothing to keep
                continue
            file = f"documents/{number:04d}.txt"
            archive.writestr(file, text)
            manifest.documents.append(
                ExportedDocument(
                    id=d.public_id,
                    file=file,
                    created_at=utc(d.created_at),
                    updated_at=utc(d.updated_at),
                    **{
                        name: getattr(d, name)
                        for name in ("name", "path", "url", "mime_type", "size", "hash")
                    },
                )
            )
        archive.writestr(MANIFEST, manifest.model_dump_json(indent=2))


def _model(db: Session, provider_id: int | None, model: str | None) -> ModelName | None:
    if not model:
        return None
    provider = db.get(Provider, provider_id) if provider_id is not None else None
    return ModelName(provider_name=provider.name if provider else None, model=model)


def _settings(db: Session, w: Workspace) -> WorkspaceSettings:
    persona = default_persona(db, w)
    return WorkspaceSettings(
        name=w.name,
        icon=w.icon,
        instructions=w.instructions,
        default_model=_model(db, w.default_provider_id, w.default_model),
        default_persona=persona.public_id if persona else None,
        switches=chosen_switches(w),
        allowed_tools=allowed_tools(w),
        tool_modes=own_tool_modes(w),
        document_search=_document_search(db, w) if (w.settings or {}).get("documents") else None,
    )


def _document_search(db: Session, w: Workspace) -> DocumentSearch:
    s = document_settings.load(w)
    source = None
    if s.engine == PROVIDER and s.provider_id is not None:
        source = db.get(Provider, s.provider_id)
    elif s.engine == API and s.server_id is not None:
        source = db.get(EmbeddingServer, s.server_id)
    return DocumentSearch(
        source_name=source.name if source else None,
        **{name: getattr(s, name) for name in DocumentSearch.model_fields if name != "source_name"},
    )


def _personas(
    db: Session, w: Workspace, conversations: list[Conversation], archive: zipfile.ZipFile
) -> list[ExportedPersona]:
    """Those of this workspace only, and those offered everywhere that it uses."""
    used = {c.persona_id for c in conversations} | {w.default_persona_id}
    rows = db.exec(
        select(Persona).where(Persona.user_id == w.user_id).order_by(col(Persona.id))
    ).all()
    exported = []
    for p in rows:
        if p.workspace_id != w.id and (p.workspace_id is not None or p.id not in used):
            continue
        picture = None
        path = avatar_path(p)
        if path is not None and path.is_file():
            picture = f"personas/{len(exported) + 1:04d}.webp"
            archive.write(path, picture, zipfile.ZIP_STORED)
        exported.append(
            ExportedPersona(
                id=p.public_id,
                picture=picture,
                model=_model(db, p.provider_id, p.model),
                allowed_tools=read_allowed(p.allowed_tools),
                tool_modes=read_modes(p.tool_modes),
                **{
                    name: getattr(p, name)
                    for name in ("name", "system_prompt", "temperature", "top_p", "max_tokens")
                },
            )
        )
    return exported


def _conversation(
    db: Session, c: Conversation, file: str, archive: zipfile.ZipFile, now: datetime | None
) -> ExportedConversation:
    archive.writestr(file, json.dumps(export_json(db, c, now), ensure_ascii=False, indent=2))
    transcripts = []
    for message_id, files in attachments_of(db, [m.id for m in get_messages(db, c)]).items():
        # Same rule as the conversation export: a file that is gone is left out.
        present = [a for a in files if file_path(a).is_file()]
        for position, a in enumerate(present):
            if (is_audio(a) or is_video(a)) and (text := text_of(a)) is not None:
                transcripts.append(Transcript(message_id=message_id, position=position, text=text))
    persona = db.get(Persona, c.persona_id) if c.persona_id is not None else None
    usable = persona is not None and persona.workspace_id in (None, c.workspace_id)
    return ExportedConversation(
        file=file,
        persona=persona.public_id if usable else None,
        last_model=_model(db, c.last_provider_id, c.last_model),
        reasoning_level=c.reasoning_level,
        title_is_auto=c.title_is_auto,
        pinned=c.pinned,
        switches={name: getattr(c, f"{name}_enabled") for name in CONVERSATION_SWITCHES},
        transcripts=transcripts,
    )
