"""Instructions given to the model about artifacts (step 34), added to the system prompt when
the conversation's « Artefacts » setting is on. The texts and the choice of the detailed
modules (step 36) are in llamatch/artifact_guides/.

Written in English (models follow English instructions best); the model still answers in
the user's language. The marker on the first line lets the fake LLM notice them.
"""

from sqlmodel import Session, col, select

from llamatch import artifact_guides
from llamatch.artifact_guides import MARKER, modules_for
from llamatch.artifact_stream import Known, artifacts_list
from llamatch.models import Artifact

__all__ = ["GUIDE", "MARKER", "artifact_instructions", "latest_type", "modules_for"]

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


def artifact_instructions(
    known: dict[str, Known],
    modules: list[str] | None = None,
    tools: bool = False,
    artifacts: bool = True,
    visuals: bool = False,
) -> str:
    """The short guides (artifacts, visuals: step 36a), the detailed modules asked for, then
    the conversation's artifacts (id, type, title, latest version). Modules of a switched off
    kind are left out."""
    listed = artifacts_list(known) if known else ""
    kept = [
        m for m in modules or [] if (m == "visual" and visuals) or (m != "visual" and artifacts)
    ]
    return artifact_guides.instructions(kept, listed, tools, artifacts, visuals)
