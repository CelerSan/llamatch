"""Artifacts of the logged-in user's conversations (step 33). Another user's artifact, or
an artifact of another user's conversation, always answers 404."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, field_validator
from sqlmodel import select

from llamatch.api.conversations import OwnConversation, check_title
from llamatch.artifacts import (
    MAX_CONTENT_CHARS,
    add_version,
    artifacts_of,
    create_artifact,
    get_version,
    latest_number,
    versions_of,
)
from llamatch.auth import CurrentUser, SessionDep
from llamatch.i18n import t
from llamatch.models import Artifact, ArtifactAuthor, ArtifactType, ArtifactVersion, Conversation

conversation_router = APIRouter(prefix="/conversations", tags=["artifacts"])
router = APIRouter(prefix="/artifacts", tags=["artifacts"])


def check_content(value: str) -> str:
    if len(value) > MAX_CONTENT_CHARS:
        raise ValueError(t("artifacts.content_too_long", max=MAX_CONTENT_CHARS))
    return value


class ArtifactCreate(BaseModel):
    type: ArtifactType
    title: str
    content: str

    _title = field_validator("title")(check_title)
    _content = field_validator("content")(check_content)


class VersionCreate(BaseModel):
    content: str
    title: str | None = None  # a new title for the artifact

    _content = field_validator("content")(check_content)

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        return None if v is None else check_title(v)


class ArtifactSummary(BaseModel):
    id: str
    conversation_id: str  # the conversation's public id (step 33a)
    type: ArtifactType
    title: str
    latest_version: int
    # Versions the model stopped writing before their end (step 34).
    incomplete_versions: list[int] = []
    created_at: datetime
    updated_at: datetime


class ArtifactDetail(ArtifactSummary):
    """The artifact with the content of one version (the latest unless asked)."""

    version: int
    content: str
    author: ArtifactAuthor
    message_id: int | None
    incomplete: bool = False
    version_created_at: datetime


class VersionSummary(BaseModel):
    number: int
    author: ArtifactAuthor
    message_id: int | None
    incomplete: bool = False
    size: int  # characters
    created_at: datetime


def summary(
    artifact: Artifact,
    conversation: Conversation,
    latest: int,
    incomplete: list[int] | None = None,
) -> ArtifactSummary:
    return ArtifactSummary(
        id=artifact.id,
        conversation_id=conversation.public_id,
        type=ArtifactType(artifact.type),
        title=artifact.title,
        latest_version=latest,
        incomplete_versions=incomplete or [],
        created_at=artifact.created_at,
        updated_at=artifact.updated_at,
    )


def detail(
    artifact: Artifact, conversation: Conversation, version: ArtifactVersion, latest: int
) -> ArtifactDetail:
    return ArtifactDetail(
        **summary(artifact, conversation, latest).model_dump(),
        version=version.number,
        content=version.content,
        author=ArtifactAuthor(version.author),
        message_id=version.message_id,
        incomplete=version.incomplete,
        version_created_at=version.created_at,
    )


def get_own_artifact(artifact_id: str, user: CurrentUser, db: SessionDep) -> Artifact:
    artifact = db.exec(
        select(Artifact).where(Artifact.id == artifact_id, Artifact.user_id == user.id)
    ).first()
    if artifact is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("artifacts.not_found"))
    return artifact


OwnArtifact = Annotated[Artifact, Depends(get_own_artifact)]


@conversation_router.get("/{conversation_id}/artifacts")
def list_artifacts(conversation: OwnConversation, db: SessionDep) -> list[ArtifactSummary]:
    """The conversation's artifacts, oldest first."""
    found = artifacts_of(db, conversation.id)
    versions = versions_of(db, [a.id for a in found])
    return [
        summary(
            a,
            conversation,
            versions[a.id][-1].number if versions[a.id] else 0,
            [v.number for v in versions[a.id] if v.incomplete],
        )
        for a in found
    ]


@conversation_router.post("/{conversation_id}/artifacts", status_code=status.HTTP_201_CREATED)
def create(
    payload: ArtifactCreate, conversation: OwnConversation, db: SessionDep
) -> ArtifactDetail:
    """A new artifact written by the user (version 1). The model's are read in its answers
    (step 34)."""
    artifact, version = create_artifact(
        db, conversation, payload.type, payload.title, payload.content, ArtifactAuthor.USER
    )
    return detail(artifact, conversation, version, 1)


@router.get("/{artifact_id}")
def read_artifact(
    artifact: OwnArtifact,
    db: SessionDep,
    version: Annotated[int | None, Query(ge=1)] = None,
) -> ArtifactDetail:
    """The latest version, or version `version`."""
    found = get_version(db, artifact.id, version)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("artifacts.version_not_found"))
    conversation = db.get(Conversation, artifact.conversation_id)
    return detail(artifact, conversation, found, latest_number(db, artifact.id))


@router.get("/{artifact_id}/versions")
def list_versions(artifact: OwnArtifact, db: SessionDep) -> list[VersionSummary]:
    """The history, oldest first (without the contents)."""
    return [
        VersionSummary(
            number=v.number,
            author=ArtifactAuthor(v.author),
            message_id=v.message_id,
            incomplete=v.incomplete,
            size=len(v.content),
            created_at=v.created_at,
        )
        for v in versions_of(db, [artifact.id])[artifact.id]
    ]


@router.post("/{artifact_id}/versions", status_code=status.HTTP_201_CREATED)
def create_version(payload: VersionCreate, artifact: OwnArtifact, db: SessionDep) -> ArtifactDetail:
    """A new version written by the user."""
    version = add_version(db, artifact, payload.content, ArtifactAuthor.USER, title=payload.title)
    conversation = db.get(Conversation, artifact.conversation_id)
    return detail(artifact, conversation, version, version.number)
