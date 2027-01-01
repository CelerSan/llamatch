"""Exporting a conversation.

- JSON (format version 3, schema in llamatch/schemas/export-v3.schema.json — versions 1 and 2
  in export-v1/v2.schema.json): the whole tree, every
  branch, with reasoning and metadata, and the artifacts with all their versions.
- Markdown: the branch being shown, readable, reasoning folded in <details> blocks.
No account or provider secret is ever exported (only provider names).
"""

import re
import unicodedata
from datetime import UTC, datetime
from typing import Any

from sqlmodel import Session, col, select

from llamatch.artifacts import artifacts_of, versions_of
from llamatch.attachments import attachments_of, file_base64
from llamatch.conversations import get_active_path, get_messages
from llamatch.document_sources import cited_numbers, place, sources_of
from llamatch.i18n import t
from llamatch.models import Conversation, Message, MessageRole, MessageStatus, Provider

EXPORT_VERSION = 3  # 2 (step 32a): tool calls in metadata.tool_rounds; 3 (step 33): artifacts


def iso(value: datetime) -> str:
    """UTC date as "2026-11-20T10:00:00Z" (SQLite drops the time zone: stored values are UTC)."""
    value = value if value.tzinfo else value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def provider_names(db: Session, messages: list[Message]) -> dict[int, str]:
    ids = {m.provider_id for m in messages if m.provider_id is not None}
    if not ids:
        return {}
    return {p.id: p.name for p in db.exec(select(Provider).where(col(Provider.id).in_(ids)))}


def _message(m: Message, names: dict[int, str], images: list) -> dict[str, Any]:
    exported: dict[str, Any] = {
        "id": m.id,
        "parent_id": m.parent_id,
        "role": m.role,
        "content": m.content,
        "reasoning": m.reasoning,
        "provider_name": names.get(m.provider_id) if m.provider_id else None,
        "model": m.model,
        "status": m.status,
        "metadata": dict(m.meta or {}),
        "created_at": iso(m.created_at),
        "updated_at": iso(m.updated_at),
    }
    if images:  # only messages with files have the field (format version 1 unchanged)
        exported["attachments"] = [
            {
                "filename": a.filename,
                "mime_type": a.mime_type,
                "size": a.size,
                "data_base64": data,
            }
            for a in images
            if (data := file_base64(a))
        ]
    return exported


def export_json(
    db: Session, conversation: Conversation, now: datetime | None = None
) -> dict[str, Any]:
    messages = get_messages(db, conversation)
    names = provider_names(db, messages)
    images = attachments_of(db, [m.id for m in messages])
    return {
        "llamatch_export_version": EXPORT_VERSION,
        "exported_at": iso(now or datetime.now(UTC)),
        "conversation": {
            "title": conversation.title,
            "created_at": iso(conversation.created_at),
            "updated_at": iso(conversation.updated_at),
            "current_leaf_id": conversation.current_leaf_id,
        },
        "messages": [_message(m, names, images.get(m.id, [])) for m in messages],
        "artifacts": _artifacts(db, conversation),
    }


def _artifacts(db: Session, conversation: Conversation) -> list[dict[str, Any]]:
    found = artifacts_of(db, conversation.id)
    versions = versions_of(db, [a.id for a in found])
    return [
        {
            "id": a.id,
            "type": a.type,
            "title": a.title,
            "created_at": iso(a.created_at),
            "updated_at": iso(a.updated_at),
            "versions": [
                {
                    "number": v.number,
                    "content": v.content,
                    "author": v.author,
                    "message_id": v.message_id,
                    **({"incomplete": True} if v.incomplete else {}),
                    "created_at": iso(v.created_at),
                }
                for v in versions[a.id]
            ],
        }
        for a in found
    ]


def _export_date(value: datetime) -> str:
    value = value if value.tzinfo else value.replace(tzinfo=UTC)
    return value.astimezone(UTC).strftime(t("export.date_format"))


def export_markdown(db: Session, conversation: Conversation, now: datetime | None = None) -> str:
    """The branch being shown, as readable Markdown."""
    path = get_active_path(db, conversation)
    names = provider_names(db, path)
    images = attachments_of(db, [m.id for m in path])
    lines = [
        f"# {conversation.title}",
        "",
        t("export.exported_on", date=_export_date(now or datetime.now(UTC))),
    ]
    for m in path:
        lines += ["", "---", ""]
        if m.role == MessageRole.USER:
            lines += [f"**{t('export.you')}**", "", m.content]
            for image in images.get(m.id, []):
                kind = (
                    t("export.attached_image")
                    if image.mime_type.startswith("image/")
                    else t("export.attached_file")
                )
                lines += ["", f"_({kind} : {image.filename})_"]
            continue
        if m.role == MessageRole.SYSTEM:
            lines += [f"**{t('export.system')}**", "", m.content]
            continue
        who = f"**{t('export.assistant')}**"
        if m.model:
            provider = names.get(m.provider_id) if m.provider_id else None
            who += f" · `{m.model}`" + (f" ({provider})" if provider else "")
        lines += [who, ""]
        if m.reasoning:
            lines += [
                "<details>",
                f"<summary>{t('export.reasoning')}</summary>",
                "",
                m.reasoning,
                "",
                "</details>",
                "",
            ]
        rounds = (m.meta or {}).get("tool_rounds") or []
        if rounds:
            lines += tool_lines(rounds)
        if m.content:
            lines.append(m.content)
            lines += source_lines(m)
        if m.status == MessageStatus.INTERRUPTED:
            lines += ["", t("export.interrupted")]
        elif m.status == MessageStatus.ERROR:
            error = (m.meta or {}).get("error") or t("export.unknown_error")
            lines += ["", t("export.failed", error=error)]
    return "\n".join(lines).rstrip() + "\n"


def source_lines(m: Message) -> list[str]:
    """The documents an answer cites (step 48)."""
    cited = cited_numbers(m.content)
    found = [s for s in sources_of(m) if s.get("n") in cited]
    if not found:
        return []
    return ["", t("export.sources"), "", *(f"- \\[{s['n']}\\] {place(s)}" for s in found)]


STATUSES = ("success", "error", "running", "interrupted", "pending", "refused")


def _fenced(text: str) -> list[str]:
    """Text of a tool in a code block (never rendered as Markdown or HTML)."""
    longest = max((len(run) for run in re.findall(r"`+", text)), default=0)
    fence = "`" * max(3, longest + 1)
    return [fence, text, fence]


def tool_lines(rounds: list[dict[str, Any]]) -> list[str]:
    """Tools called by an answer (step 32a), folded in a <details> block."""
    calls = [c for r in rounds for c in r.get("calls", [])]
    lines = ["<details>", f"<summary>{t('export.tools_used', count=len(calls))}</summary>", ""]
    for tool_round in rounds:
        if tool_round.get("content"):
            lines += [tool_round["content"], ""]
        for c in tool_round.get("calls", []):
            raw = c.get("status", "")
            status = t(f"export.status.{raw}") if raw in STATUSES else raw
            lines += [f"**{c.get('name')}** — {status}", "", t("export.arguments"), ""]
            lines += _fenced(str(c.get("arguments", ""))) + ["", t("export.result"), ""]
            lines += _fenced(str(c.get("result", ""))) + [""]
    return lines + ["</details>", ""]


def file_name(title: str, extension: str, kind: str = "conversation") -> str:
    """ "Tri Python : les bases !" → "llamatch-tri-python-les-bases.md" (ASCII only)."""
    ascii_title = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_title.lower()).strip("-")[:60].strip("-")
    return f"llamatch-{slug or kind}.{extension}"
