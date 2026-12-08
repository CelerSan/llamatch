"""Artifacts (step 33): versioned documents attached to a conversation.

An artifact has a short readable id ("art_a1b2c3") that the model uses to refer to it
(step 34), a type, a title, and versions numbered 1, 2, 3… without gaps. A version is never
changed: every edit, by the model or the user, adds one. The owner is the conversation's
owner (user_id is copied, so a query by user never needs a join).
"""

import secrets

from sqlalchemy import func
from sqlmodel import Session, col, select

from llamatch.models import (
    Artifact,
    ArtifactAuthor,
    ArtifactVersion,
    Conversation,
    utc_now,
)

ID_PREFIX = "art_"
MAX_CONTENT_CHARS = 1_000_000  # one version; a mini-application stays far below


def new_artifact_id(db: Session) -> str:
    """ "art_" + 6 hexadecimal characters (16 million values), drawn again if already used."""
    while True:
        candidate = ID_PREFIX + secrets.token_hex(3)
        if db.get(Artifact, candidate) is None:
            return candidate


def latest_number(db: Session, artifact_id: str) -> int:
    found = db.exec(
        select(func.max(ArtifactVersion.number)).where(ArtifactVersion.artifact_id == artifact_id)
    ).one()
    return found or 0


def create_artifact(
    db: Session,
    conversation: Conversation,
    type: str,
    title: str,
    content: str,
    author: ArtifactAuthor,
    message_id: int | None = None,
    artifact_id: str | None = None,
    incomplete: bool = False,
) -> tuple[Artifact, ArtifactVersion]:
    """A new artifact and its version 1. `artifact_id`: one drawn beforehand with
    new_artifact_id() (step 34: announced to the browser while the model writes it)."""
    now = utc_now()
    artifact = Artifact(
        id=artifact_id or new_artifact_id(db),
        user_id=conversation.user_id,
        conversation_id=conversation.id,
        type=type,
        title=title,
        created_at=now,
        updated_at=now,
    )
    db.add(artifact)
    db.flush()
    version = ArtifactVersion(
        artifact_id=artifact.id,
        number=1,
        content=content,
        author=author,
        message_id=message_id,
        incomplete=incomplete,
        created_at=now,
    )
    db.add(version)
    db.commit()
    db.refresh(artifact)
    db.refresh(version)
    return artifact, version


def add_version(
    db: Session,
    artifact: Artifact,
    content: str,
    author: ArtifactAuthor,
    message_id: int | None = None,
    title: str | None = None,
    incomplete: bool = False,
) -> ArtifactVersion:
    """The next version (latest number + 1; the unique (artifact, number) pair guards gaps
    and duplicates). A new title, if given, applies to the artifact."""
    now = utc_now()
    version = ArtifactVersion(
        artifact_id=artifact.id,
        number=latest_number(db, artifact.id) + 1,
        content=content,
        author=author,
        message_id=message_id,
        incomplete=incomplete,
        created_at=now,
    )
    if title is not None:
        artifact.title = title
    artifact.updated_at = now
    db.add(version)
    db.add(artifact)
    db.commit()
    db.refresh(version)
    return version


def get_version(db: Session, artifact_id: str, number: int | None = None) -> ArtifactVersion | None:
    """Version `number`, or the latest one."""
    query = select(ArtifactVersion).where(ArtifactVersion.artifact_id == artifact_id)
    if number is not None:
        return db.exec(query.where(ArtifactVersion.number == number)).first()
    return db.exec(query.order_by(col(ArtifactVersion.number).desc())).first()


def versions_of(db: Session, artifact_ids: list[str]) -> dict[str, list[ArtifactVersion]]:
    """Every version of these artifacts, oldest first."""
    found: dict[str, list[ArtifactVersion]] = {i: [] for i in artifact_ids}
    if not artifact_ids:
        return found
    rows = db.exec(
        select(ArtifactVersion)
        .where(col(ArtifactVersion.artifact_id).in_(artifact_ids))
        .order_by(col(ArtifactVersion.artifact_id), col(ArtifactVersion.number))
    ).all()
    for v in rows:
        found[v.artifact_id].append(v)
    return found


def artifacts_of(db: Session, conversation_id: int) -> list[Artifact]:
    """A conversation's artifacts, oldest first."""
    return list(
        db.exec(
            select(Artifact)
            .where(Artifact.conversation_id == conversation_id)
            .order_by(col(Artifact.created_at), col(Artifact.id))
        ).all()
    )
