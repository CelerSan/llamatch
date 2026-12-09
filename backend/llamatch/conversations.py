"""Conversation trees.

Each message points to its parent (None for a first message). Messages sharing the same
parent are "siblings": variants created by a regeneration or an edit. The conversation's
`current_leaf_id` selects which branch is shown: the active path goes from that message up
to the root.
"""

from dataclasses import dataclass

from sqlmodel import Session, col, select

from llamatch.models import Attachment, Conversation, Message


def _ordered(query):
    return query.order_by(col(Message.created_at), col(Message.id))


def get_messages(db: Session, conversation: Conversation) -> list[Message]:
    """All messages of a conversation, oldest first (one query)."""
    return list(
        db.exec(_ordered(select(Message).where(Message.conversation_id == conversation.id)))
    )


def get_children(db: Session, message: Message) -> list[Message]:
    """Direct answers/variants following `message`, oldest first."""
    return list(db.exec(_ordered(select(Message).where(Message.parent_id == message.id))))


def get_active_path(db: Session, conversation: Conversation) -> list[Message]:
    """Messages from the root down to the current leaf. Empty when there is no leaf
    (new conversation) or when the leaf does not belong to the conversation."""
    by_id = {m.id: m for m in get_messages(db, conversation)}
    return _path_to(by_id, conversation.current_leaf_id)


def path_to(db: Session, conversation: Conversation, message_id: int | None) -> list[Message]:
    """Messages from the root down to `message_id` (empty for None)."""
    by_id = {m.id: m for m in get_messages(db, conversation)}
    return _path_to(by_id, message_id)


def _path_to(by_id: dict[int, Message], leaf_id: int | None) -> list[Message]:
    path: list[Message] = []
    seen: set[int] = set()
    node = by_id.get(leaf_id) if leaf_id is not None else None
    while node is not None and node.id not in seen:  # `seen` guards against a corrupt cycle
        seen.add(node.id)
        path.append(node)
        node = by_id.get(node.parent_id) if node.parent_id is not None else None
    path.reverse()
    return path


def latest_leaf(db: Session, conversation: Conversation, message_id: int) -> int:
    """The end of the most recent branch below `message_id`: from that message, keep going to
    its newest answer or follow-up until there is none. Choosing a variant shows its latest
    continuation."""
    children: dict[int, int] = {}  # parent → newest child (messages are oldest first)
    for m in get_messages(db, conversation):
        if m.parent_id is not None:
            children[m.parent_id] = m.id
    current = message_id
    seen = {current}
    while current in children and children[current] not in seen:
        current = children[current]
        seen.add(current)
    return current


@dataclass
class PathEntry:
    message: Message
    sibling_count: int  # number of variants at this place, including this one
    sibling_position: int  # 1-based rank of this variant among them ("2 / 3")
    sibling_ids: list[int]  # every variant, oldest first (to move to another one)


def active_path_with_siblings(db: Session, conversation: Conversation) -> list[PathEntry]:
    messages = get_messages(db, conversation)
    by_id = {m.id: m for m in messages}
    siblings: dict[int | None, list[int]] = {}
    for m in messages:  # already ordered oldest first
        siblings.setdefault(m.parent_id, []).append(m.id)
    entries = []
    for m in _path_to(by_id, conversation.current_leaf_id):
        group = siblings[m.parent_id]
        entries.append(PathEntry(m, len(group), group.index(m.id) + 1, list(group)))
    return entries


EXCERPT_LENGTH = 60


def excerpt(text: str, length: int = EXCERPT_LENGTH) -> str:
    """The start of a message on one line ("…" when cut)."""
    line = " ".join(text.split())
    return line if len(line) <= length else line[: length - 1].rstrip() + "…"


@dataclass
class TreeNode:
    message: Message
    children: list["TreeNode"]


def build_tree(db: Session, conversation: Conversation) -> list[TreeNode]:
    """Every message of the conversation as a tree (first messages are the roots; variants are
    siblings, oldest first)."""
    nodes = {m.id: TreeNode(m, []) for m in get_messages(db, conversation)}
    roots: list[TreeNode] = []
    for node in nodes.values():  # oldest first, so children keep their order
        parent = nodes.get(node.message.parent_id) if node.message.parent_id else None
        (parent.children if parent else roots).append(node)
    return roots


def duplicate_path(db: Session, conversation: Conversation, message_id: int) -> Conversation:
    """A new conversation of the same user holding a copy of the branch from the first message
    down to `message_id` (the original conversation is not changed)."""
    source = path_to(db, conversation, message_id)
    copy = Conversation(
        user_id=conversation.user_id,
        title=excerpt(f"{conversation.title} (copie)", 200),
        last_provider_id=conversation.last_provider_id,
        last_model=conversation.last_model,
        artifacts_enabled=conversation.artifacts_enabled,
        visuals_enabled=conversation.visuals_enabled,
        cards_enabled=conversation.cards_enabled,
        autofix_enabled=conversation.autofix_enabled,
    )
    db.add(copy)
    db.flush()
    parent_id: int | None = None
    for original in source:
        status = original.status
        if status == "streaming":  # an answer still being written is copied as it is now
            status = "interrupted"
        message = Message(
            conversation_id=copy.id,
            parent_id=parent_id,
            role=original.role,
            content=original.content,
            reasoning=original.reasoning,
            provider_id=original.provider_id,
            model=original.model,
            status=status,
            meta=dict(original.meta or {}),
            created_at=original.created_at,
            updated_at=original.updated_at,
        )
        db.add(message)
        db.flush()
        for image in db.exec(select(Attachment).where(Attachment.message_id == original.id)):
            # Same file, a second attachment: it stays while one of them exists.
            db.add(
                Attachment(
                    user_id=image.user_id,
                    message_id=message.id,
                    filename=image.filename,
                    mime_type=image.mime_type,
                    size=image.size,
                    storage_name=image.storage_name,
                )
            )
        parent_id = message.id
    copy.current_leaf_id = parent_id
    db.add(copy)
    db.commit()
    db.refresh(copy)
    return copy
