"""Full-text search in a user's conversations (step 69).

Two SQLite FTS5 indexes, messages and titles, kept up to date by SQL triggers (migration 0041).
Case and accents are ignored, and every word may be the beginning of a longer one.
"""

import re
from dataclasses import dataclass, field

from sqlalchemy import bindparam, text
from sqlmodel import Session, col, select

from llamatch.models import Conversation, Workspace

MAX_WORDS = 12
MAX_RESULTS = 50
EXCERPT_WORDS = 24

# Put by SQLite around the words found in an excerpt.
START, END = "\x02", "\x03"

# What would only be noise in an excerpt: Markdown signs, marks of visuals, cards and artifacts.
_NOISE = re.compile(r"\[\[/?[a-z]+[^\]\n]*\]\]|\*{2,}|_{2,}|`+|~{3,}|^\s*#{1,6}\s|^\s*>\s", re.M)
# The tags of a drawing or a page, whole or cut by the ends of the excerpt; never one that
# holds a word found.
_TAGS = re.compile(
    r"</?[a-zA-Z][^<>\x02\x03]*>|(?<=^…)[^<>\x02\x03]*[\"/]\s*>|<[a-zA-Z/][^<>\x02\x03]*(?=…$)"
)


@dataclass
class Part:
    """A piece of an excerpt: a word that was searched for, or the text around."""

    text: str
    match: bool


@dataclass
class Found:
    conversation: Conversation
    workspace: Workspace
    message_id: int | None = None  # the message that answers best; None: only the title does
    excerpt: list[Part] = field(default_factory=list)


def match_query(words: str) -> str | None:
    """What the user typed, as an FTS5 query: every word must be there, or the beginning of
    one. Each word is quoted, so no FTS5 operator can be written. None: nothing to search."""
    terms = []
    for word in words.split()[:MAX_WORDS]:
        word = "".join(c if c.isprintable() else " " for c in word).strip()
        if not any(c.isalnum() for c in word):
            continue
        # « œ » and « æ » are letters, not accents: both spellings are searched for.
        plain = re.sub("æ", "ae", re.sub("œ", "oe", word.lower()))
        spellings = {plain, plain.replace("oe", "œ").replace("ae", "æ"), plain.replace("oe", "œ")}
        quoted = sorted('"' + s.replace('"', '""') + '"*' for s in spellings)
        terms.append(f"({' OR '.join(quoted)})")
    return " AND ".join(terms) or None


def excerpt_parts(marked: str) -> list[Part]:
    """An excerpt marked by SQLite, on one line, cut where the words found begin and end."""
    line = " ".join(_NOISE.sub(" ", _TAGS.sub(" ", marked)).split())
    parts = []
    for piece in re.split(f"({START}[^{END}]*{END}?)", line):
        content = piece.strip(START + END)
        if content:
            parts.append(Part(content, piece.startswith(START)))
    return parts


_MESSAGES = text(
    # min() keeps, for each conversation, the message that answers best.
    """
    SELECT conversation_id, id FROM (
      SELECT m.conversation_id AS conversation_id, m.id AS id, min(hit.score)
      FROM (SELECT rowid AS id, rank AS score FROM messages_fts
            WHERE messages_fts MATCH :query) AS hit
      JOIN messages m ON m.id = hit.id
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.user_id = :user_id AND m.role IN ('user', 'assistant')
      GROUP BY m.conversation_id
    )
    """
)
_TITLES = text(
    """
    SELECT c.id FROM conversations_fts JOIN conversations c ON c.id = conversations_fts.rowid
    WHERE conversations_fts MATCH :query AND c.user_id = :user_id
    """
)
_EXCERPTS = text(
    f"""
    SELECT rowid, snippet(messages_fts, 0, char(2), char(3), '…', {EXCERPT_WORDS})
    FROM messages_fts WHERE messages_fts MATCH :query AND rowid IN :ids
    """
).bindparams(bindparam("ids", expanding=True))


def search(db: Session, user_id: int, words: str) -> list[Found]:
    """The user's conversations whose title or one message has every word: titles first, then
    the most recent ones."""
    query = match_query(words)
    if query is None:
        return []
    asked = {"query": query, "user_id": user_id}
    messages: dict[int, int] = {row[0]: row[1] for row in db.execute(_MESSAGES, asked)}
    titles = {row[0] for row in db.execute(_TITLES, asked)}
    found: list[Found] = []
    # Two lists rather than one long "IN": titles first, each most recent first.
    for ids in (titles, messages.keys() - titles):
        rows = db.exec(
            select(Conversation, Workspace)
            .join(Workspace, col(Workspace.id) == col(Conversation.workspace_id))
            .where(Conversation.user_id == user_id, col(Conversation.id).in_(ids))
            .order_by(col(Conversation.updated_at).desc(), col(Conversation.id).desc())
            .limit(MAX_RESULTS - len(found))
        ).all()
        found += [Found(c, w, messages.get(c.id)) for c, w in rows]
    shown = [f.message_id for f in found if f.message_id is not None]
    excerpts = {
        row[0]: excerpt_parts(row[1])
        for row in db.execute(_EXCERPTS, {"query": query, "ids": shown})
    }
    for f in found:
        f.excerpt = excerpts.get(f.message_id, [])
    return found
