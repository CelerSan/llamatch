"""Instructions given to the model about artifacts (step 34), added to the system prompt when
the conversation's « Artefacts » setting is on. The texts and the choice of the detailed
modules (step 36) are in llamatch/artifact_guides/.

Written in English (models follow English instructions best); the model still answers in
the user's language. The marker on the first line lets the fake LLM notice them.
"""

import html
import re

from sqlmodel import Session, col, select

from llamatch import artifact_guides
from llamatch.artifact_guides import MARKER, modules_for
from llamatch.artifact_stream import Known, artifacts_list
from llamatch.artifacts import get_version
from llamatch.models import Artifact

__all__ = [
    "GUIDE",
    "MARKER",
    "artifact_contents",
    "artifact_instructions",
    "contents_budget",
    "latest_type",
    "mentioned",
    "modules_for",
]

# "@art_x" in a message names an artifact (step 38: « Demander une modification »).
MENTION = re.compile(r"@(art_[a-z0-9]{1,12})\b")
CONTENTS_INTRO = (
    "Latest content of the artifacts the user names (@id) or has open (those you wrote last "
    "are in full in your past answers instead). When you change one, copy the <old> texts of "
    "an <artifact_edit> exactly from here."
)

GUIDE = artifact_guides.base()


def latest_type(db: Session, conversation_id: int) -> str | None:
    """Type of the conversation's most recently changed artifact, if any."""
    found = db.exec(
        select(Artifact.type)
        .where(Artifact.conversation_id == conversation_id)
        .order_by(col(Artifact.updated_at).desc(), col(Artifact.id).desc())
        .limit(1)
    ).first()
    return found


def mentioned(message: str, open_artifact: str | None, known: dict[str, Known]) -> list[str]:
    """The conversation's artifacts the user is talking about: named with @id in the
    message, then the one open in the panel."""
    ids = [*MENTION.findall(message), *([open_artifact] if open_artifact else [])]
    return [i for i in dict.fromkeys(ids) if i in known]


def contents_budget(max_context: int | None, max_tokens: int | None) -> int:
    """Characters of artifact content given to the model: at most half of what the context
    leaves (about 4 characters a token), between 4 000 and 100 000."""
    if not max_context:
        return 60_000
    room = (max_context - (max_tokens or 0)) * 4 // 2
    return max(4_000, min(100_000, room))


def written_in_history(
    db: Session, ids: list[str], path_ids: set[int], budget: int
) -> tuple[dict[int, dict[str, tuple[int, str]]], int]:
    """The latest versions of these artifacts written by an answer sent with the history:
    they go back in full inside that answer (see for_model()), not in the system prompt.
    Returns {answer id: {artifact id: (version, content)}} and the budget left."""
    found: dict[int, dict[str, tuple[int, str]]] = {}
    for artifact_id in ids:
        version = get_version(db, artifact_id)
        if (
            version is None
            or version.author != "llm"
            or version.message_id not in path_ids
            or len(version.content) > budget
        ):
            continue
        found.setdefault(version.message_id, {})[artifact_id] = (version.number, version.content)
        budget -= len(version.content)
    return found, budget


def artifact_contents(db: Session, ids: list[str], known: dict[str, Known], budget: int) -> str:
    """The latest version of each artifact, in full while the budget allows (the rest is cut,
    and says so)."""
    parts = []
    for artifact_id in ids:
        version = get_version(db, artifact_id)
        if version is None or budget <= 0:
            continue
        k = known[artifact_id]
        text = version.content
        if len(text) > budget:
            text = f"{text[:budget]}\n[… {len(text) - budget} more characters not shown]"
        budget -= len(text)
        title = html.escape(k.title, quote=True)
        parts.append(
            f'<artifact_content id="{artifact_id}" type="{k.type}" title="{title}" '
            f'version="{version.number}">\n{text}\n</artifact_content>'
        )
    return "\n\n".join([CONTENTS_INTRO, *parts]) if parts else ""


def artifact_instructions(
    known: dict[str, Known],
    modules: list[str] | None = None,
    tools: bool = False,
    artifacts: bool = True,
    visuals: bool = False,
    contents: str = "",
    cards: bool = False,
    card_tool: bool = False,
) -> str:
    """The short guides (artifacts, visuals: step 36a), the detailed modules asked for, then
    the conversation's artifacts (id, type, title, latest version). Modules of a switched off
    kind are left out."""
    listed = artifacts_list(known) if known else ""
    kept = [
        m for m in modules or [] if (m == "visual" and visuals) or (m != "visual" and artifacts)
    ]
    return artifact_guides.instructions(
        kept, listed, tools, artifacts, visuals, contents, cards, card_tool
    )
