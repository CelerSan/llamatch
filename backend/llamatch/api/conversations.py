"""The logged-in user's conversations. Another user's conversation always answers 404
(never 403, so its existence is not revealed)."""

import json
from datetime import datetime
from typing import Annotated, Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, field_validator
from sqlmodel import col, select

from llamatch.attachments import attachments_of, remove_unused_files
from llamatch.auth import CurrentUser, SessionDep
from llamatch.conversations import (
    PathEntry,
    TreeNode,
    active_path_with_siblings,
    build_tree,
    duplicate_path,
    excerpt,
    latest_leaf,
)
from llamatch.export import export_json, export_markdown, file_name
from llamatch.i18n import t
from llamatch.models import Conversation, Message, MessageRole, MessageStatus, Provider

router = APIRouter(prefix="/conversations", tags=["conversations"])


def check_title(value: str) -> str:
    value = value.strip()
    if not value or len(value) > 200:
        raise ValueError(t("conversations.title_required"))
    return value


class ConversationCreate(BaseModel):
    """auto_title: the title may be replaced by one written by the model after the first
    answer (always the case without a title)."""

    title: str | None = None
    auto_title: bool = False

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        return None if v is None or not v.strip() else check_title(v)


class ConversationUpdate(BaseModel):
    """Omitted fields are unchanged. current_leaf_id selects the branch to show: any message of
    this conversation; the branch then goes on to that message's latest continuation."""

    title: str | None = None
    current_leaf_id: int | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        return None if v is None else check_title(v)


class ConversationSummary(BaseModel):
    id: str  # the public id (step 33a), never the internal number
    title: str
    created_at: datetime
    updated_at: datetime


class AttachmentInfo(BaseModel):
    id: int
    filename: str
    mime_type: str
    size: int


class MessageView(BaseModel):
    id: int
    parent_id: int | None
    role: MessageRole
    content: str
    reasoning: str | None
    provider_id: int | None
    provider_name: str | None  # None when the provider was deleted
    model: str | None
    status: MessageStatus
    metadata: dict[str, Any]
    created_at: datetime
    updated_at: datetime
    sibling_count: int
    sibling_position: int
    sibling_ids: list[int]  # every variant at this place, oldest first
    attachments: list[AttachmentInfo]  # images sent with the message (GET /api/attachments/{id})


class ConversationDetail(ConversationSummary):
    current_leaf_id: int | None
    # Model of the last message sent, offered again when the conversation is reopened.
    last_provider_id: int | None
    last_model: str | None
    # « Outils MCP » switch of the composer (step 32c).
    mcp_enabled: bool = False
    # « Artefacts » switch of the composer (step 34).
    artifacts_enabled: bool = True
    # « Visuels » switch of the composer (step 36a).
    visuals_enabled: bool = True
    # « Corriger automatiquement » switch of the composer (step 36b).
    autofix_enabled: bool = True
    # « Cartes » switch of the composer (step 39a).
    cards_enabled: bool = True
    # Reasoning level of the composer (step 32d): off | low | medium | high; null = automatic.
    reasoning_level: str | None = None
    messages: list[MessageView]  # the active path, from the first message to the leaf


def summary(c: Conversation) -> ConversationSummary:
    return ConversationSummary(
        id=c.public_id, title=c.title, created_at=c.created_at, updated_at=c.updated_at
    )


def message_view(
    entry: PathEntry, provider_names: dict[int, str], images: dict[int, list] | None = None
) -> MessageView:
    m = entry.message
    return MessageView(
        id=m.id,
        parent_id=m.parent_id,
        role=MessageRole(m.role),
        content=m.content,
        reasoning=m.reasoning,
        provider_id=m.provider_id,
        provider_name=provider_names.get(m.provider_id) if m.provider_id else None,
        model=m.model,
        status=MessageStatus(m.status),
        metadata=m.meta or {},
        created_at=m.created_at,
        updated_at=m.updated_at,
        sibling_count=entry.sibling_count,
        sibling_position=entry.sibling_position,
        sibling_ids=entry.sibling_ids,
        attachments=[
            AttachmentInfo(id=a.id, filename=a.filename, mime_type=a.mime_type, size=a.size)
            for a in (images or {}).get(m.id, [])
        ],
    )


def detail(db: SessionDep, c: Conversation) -> ConversationDetail:
    path = active_path_with_siblings(db, c)
    images = attachments_of(db, [e.message.id for e in path])
    ids = {e.message.provider_id for e in path if e.message.provider_id is not None}
    names = (
        {p.id: p.name for p in db.exec(select(Provider).where(col(Provider.id).in_(ids)))}
        if ids
        else {}
    )
    return ConversationDetail(
        **summary(c).model_dump(),
        current_leaf_id=c.current_leaf_id,
        mcp_enabled=c.mcp_enabled,
        artifacts_enabled=c.artifacts_enabled,
        visuals_enabled=c.visuals_enabled,
        cards_enabled=c.cards_enabled,
        autofix_enabled=c.autofix_enabled,
        reasoning_level=c.reasoning_level,
        last_provider_id=c.last_provider_id,
        last_model=c.last_model,
        messages=[message_view(e, names, images) for e in path],
    )


def get_own_conversation(conversation_id: str, user: CurrentUser, db: SessionDep) -> Conversation:
    """By its public id (step 33a): an internal number is never accepted."""
    conversation = db.exec(
        select(Conversation).where(
            Conversation.public_id == conversation_id, Conversation.user_id == user.id
        )
    ).first()
    if conversation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("conversations.not_found"))
    return conversation


OwnConversation = Annotated[Conversation, Depends(get_own_conversation)]


@router.get("")
def list_conversations(user: CurrentUser, db: SessionDep) -> list[ConversationSummary]:
    """Most recently active first."""
    rows = db.exec(
        select(Conversation)
        .where(Conversation.user_id == user.id)
        .order_by(col(Conversation.updated_at).desc(), col(Conversation.id).desc())
    ).all()
    return [summary(c) for c in rows]


# « Artefacts » switch of a new conversation (step 34). The tests of earlier steps turn it off
# (tests/conftest.py), so the artifact instructions do not change what they check.
ARTIFACTS_ON_BY_DEFAULT = True
# « Visuels » switch of a new conversation (step 36a), turned off the same way.
VISUALS_ON_BY_DEFAULT = True
CARDS_ON_BY_DEFAULT = True  # step 39a


@router.post("", status_code=status.HTTP_201_CREATED)
def create_conversation(
    payload: ConversationCreate, user: CurrentUser, db: SessionDep
) -> ConversationDetail:
    conversation = Conversation(
        user_id=user.id,
        title=payload.title or t("conversations.default_title"),
        title_is_auto=payload.auto_title or payload.title is None,
        artifacts_enabled=ARTIFACTS_ON_BY_DEFAULT,
        visuals_enabled=VISUALS_ON_BY_DEFAULT,
        cards_enabled=CARDS_ON_BY_DEFAULT,
    )
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return detail(db, conversation)


@router.get("/{conversation_id}")
def read_conversation(conversation: OwnConversation, db: SessionDep) -> ConversationDetail:
    return detail(db, conversation)


@router.patch("/{conversation_id}")
def update_conversation(
    payload: ConversationUpdate, conversation: OwnConversation, db: SessionDep
) -> ConversationDetail:
    changed = payload.model_fields_set
    if "title" in changed and payload.title is not None:
        conversation.title = payload.title
        conversation.title_is_auto = False  # chosen by the user: never replaced
    if "current_leaf_id" in changed and payload.current_leaf_id is not None:
        leaf = db.get(Message, payload.current_leaf_id)
        if leaf is None or leaf.conversation_id != conversation.id:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                t("chat.message_not_in_conversation"),
            )
        conversation.current_leaf_id = latest_leaf(db, conversation, leaf.id)
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return detail(db, conversation)


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(conversation: OwnConversation, db: SessionDep) -> None:
    # The database deletes its messages and their images (ON DELETE CASCADE); then the image
    # files nothing refers to any more are deleted.
    db.delete(conversation)
    db.commit()
    remove_unused_files(db)


# --- tree and duplication --------------------------------------------------------


class TreeNodeView(BaseModel):
    id: int
    role: MessageRole
    excerpt: str  # first 60 characters, on one line
    model: str | None
    status: MessageStatus
    tool_calls: int = 0  # tools called by this answer (step 32a)
    children: list["TreeNodeView"]


class ConversationTree(BaseModel):
    current_leaf_id: int | None
    roots: list[TreeNodeView]


def tree_view(node: TreeNode) -> TreeNodeView:
    m = node.message
    rounds = (m.meta or {}).get("tool_rounds") or []
    calls = sum(len(r.get("calls", [])) for r in rounds)
    return TreeNodeView(
        id=m.id,
        role=MessageRole(m.role),
        excerpt=excerpt(m.content)
        if m.content or not calls
        else t("conversations.tools_called", count=calls),
        model=m.model,
        status=MessageStatus(m.status),
        tool_calls=calls,
        children=[tree_view(child) for child in node.children],
    )


@router.get("/{conversation_id}/tree")
def conversation_tree(conversation: OwnConversation, db: SessionDep) -> ConversationTree:
    """Every message of the conversation, every branch included."""
    return ConversationTree(
        current_leaf_id=conversation.current_leaf_id,
        roots=[tree_view(root) for root in build_tree(db, conversation)],
    )


class DuplicateRequest(BaseModel):
    message_id: int


@router.post("/{conversation_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_conversation(
    payload: DuplicateRequest, conversation: OwnConversation, db: SessionDep
) -> ConversationDetail:
    """A new conversation with the branch from the first message down to `message_id`."""
    message = db.get(Message, payload.message_id)
    if message is None or message.conversation_id != conversation.id:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t("chat.message_not_in_conversation"),
        )
    return detail(db, duplicate_path(db, conversation, message.id))


# --- export ------------------------------------------------------------------------


@router.get(
    "/{conversation_id}/export",
    responses={
        200: {
            "content": {"application/json": {}, "text/markdown": {}},
            "description": "The file to download",
        }
    },
)
def export_conversation(
    conversation: OwnConversation,
    db: SessionDep,
    format: Annotated[Literal["json", "md"], Query()] = "json",
) -> Response:
    """JSON: the whole conversation, every branch (llamatch/schemas/). Markdown: the branch
    being shown, readable."""
    if format == "md":
        body = export_markdown(db, conversation)
        media_type = "text/markdown; charset=utf-8"
    else:
        body = json.dumps(export_json(db, conversation), ensure_ascii=False, indent=2) + "\n"
        media_type = "application/json"
    name = file_name(conversation.title, format)
    disposition = f"attachment; filename=\"{name}\"; filename*=UTF-8''{quote(name)}"
    return Response(
        content=body.encode(), media_type=media_type, headers={"Content-Disposition": disposition}
    )
