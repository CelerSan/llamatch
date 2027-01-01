"""The logged-in user's personas (step 42). Another user's persona always answers 404."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator

from llamatch.api.chat import ModelChoice, check_model_id, usable_provider
from llamatch.api.model_settings import check_prompt, check_temperature
from llamatch.api.tools import AllowedTools, check_known
from llamatch.attachments import AttachmentError, decode
from llamatch.auth import CurrentUser, SessionDep
from llamatch.i18n import t
from llamatch.llm.catalog import can_use_model
from llamatch.models import Persona, Provider, User, Workspace, utc_now
from llamatch.personas import (
    AVATAR_MIME,
    avatar_path,
    delete_persona,
    find_persona,
    forget_default,
    set_avatar,
    user_personas,
)
from llamatch.tools.approval import ToolMode, read_allowed, read_modes
from llamatch.workspaces import find_workspace

router = APIRouter(prefix="/personas", tags=["personas"])

MAX_PERSONAS = 200  # per user


def check_name(v: str) -> str:
    v = v.strip()
    if not v or len(v) > 100:
        raise ValueError(t("personas.name_required"))
    return v


class PersonaInput(BaseModel):
    """Every field, each time. Empty settings: those of the model. workspace_id null: offered
    in every workspace. allowed_tools null: every tool; tool_modes: only those that replace the
    mode of the workspace (step 60)."""

    name: str
    provider_id: int
    model: str
    system_prompt: str | None = None
    temperature: float | None = None
    top_p: float | None = None
    max_tokens: int | None = None
    workspace_id: str | None = None
    allowed_tools: AllowedTools = None
    tool_modes: dict[str, ToolMode] = Field(default_factory=dict)

    _name = field_validator("name")(check_name)
    _model = field_validator("model")(check_model_id)
    _prompt = field_validator("system_prompt")(check_prompt)
    _temperature = field_validator("temperature")(check_temperature)

    @field_validator("top_p")
    @classmethod
    def _top_p(cls, v: float | None) -> float | None:
        if v is not None and not 0 < v <= 1:
            raise ValueError(t("model_settings.top_p"))
        return v

    @field_validator("max_tokens")
    @classmethod
    def _max_tokens(cls, v: int | None) -> int | None:
        if v is not None and not 1 <= v <= 1_000_000:
            raise ValueError(t("personas.max_tokens"))
        return v


class PersonaView(BaseModel):
    id: str  # the public id, never the internal number
    name: str
    avatar_url: str | None  # changes with the picture
    provider_id: int | None  # null: the provider was deleted
    provider_name: str | None
    model: str
    system_prompt: str | None
    temperature: float | None
    top_p: float | None
    max_tokens: int | None
    workspace_id: str | None
    allowed_tools: list[str] | None
    tool_modes: dict[str, ToolMode]
    available: bool  # its model can be used now by this user
    created_at: datetime
    updated_at: datetime


class AvatarUpload(BaseModel):
    data_base64: str


def view(db: SessionDep, user: User, p: Persona) -> PersonaView:
    provider = db.get(Provider, p.provider_id) if p.provider_id is not None else None
    workspace = db.get(Workspace, p.workspace_id) if p.workspace_id is not None else None
    return PersonaView(
        id=p.public_id,
        name=p.name,
        avatar_url=(
            f"/api/personas/{p.public_id}/avatar?v={p.avatar.split('.')[0][:8]}"
            if p.avatar
            else None
        ),
        provider_id=p.provider_id,
        provider_name=provider.name if provider else None,
        model=p.model,
        system_prompt=p.system_prompt,
        temperature=p.temperature,
        top_p=p.top_p,
        max_tokens=p.max_tokens,
        workspace_id=workspace.public_id if workspace else None,
        allowed_tools=read_allowed(p.allowed_tools),
        tool_modes=read_modes(p.tool_modes),
        available=provider is not None and can_use_model(db, user, provider.id, p.model),
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


def get_own_persona(persona_id: str, user: CurrentUser, db: SessionDep) -> Persona:
    persona = find_persona(db, user.id, persona_id)
    if persona is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("personas.not_found"))
    return persona


OwnPersona = Annotated[Persona, Depends(get_own_persona)]


def apply(db: SessionDep, user: User, persona: Persona, payload: PersonaInput) -> None:
    workspace = None
    if payload.workspace_id is not None:
        workspace = find_workspace(db, user.id, payload.workspace_id)
        if workspace is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, t("workspaces.not_found"))
    if (payload.provider_id, payload.model) != (persona.provider_id, persona.model):
        # Same rules as for sending a message: 422 or 403. An unchanged model is kept as it
        # is, so a persona whose server is off today can still be renamed.
        usable_provider(db, user, ModelChoice(provider_id=payload.provider_id, model=payload.model))
    check_known(
        db,
        {*(payload.allowed_tools or []), *payload.tool_modes},
        {*(persona.allowed_tools or []), *(persona.tool_modes or {})},
    )
    persona.name = payload.name
    persona.provider_id = payload.provider_id
    persona.model = payload.model
    persona.system_prompt = payload.system_prompt
    persona.temperature = payload.temperature
    persona.top_p = payload.top_p
    persona.max_tokens = payload.max_tokens
    persona.workspace_id = workspace.id if workspace else None
    persona.allowed_tools = payload.allowed_tools
    persona.tool_modes = {name: mode.value for name, mode in payload.tool_modes.items()} or None
    if workspace is not None and persona.id is not None:
        forget_default(db, persona, keep_workspace=workspace.id)


def saved(db: SessionDep, user: User, persona: Persona) -> PersonaView:
    db.add(persona)
    db.commit()
    db.refresh(persona)
    return view(db, user, persona)


@router.get("")
def list_personas(user: CurrentUser, db: SessionDep) -> list[PersonaView]:
    """By name."""
    return [view(db, user, p) for p in user_personas(db, user.id)]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_persona(payload: PersonaInput, user: CurrentUser, db: SessionDep) -> PersonaView:
    if len(user_personas(db, user.id)) >= MAX_PERSONAS:
        raise HTTPException(status.HTTP_409_CONFLICT, t("personas.limit_reached", max=MAX_PERSONAS))
    persona = Persona(user_id=user.id, name=payload.name, model="")
    apply(db, user, persona, payload)
    return saved(db, user, persona)


@router.get("/{persona_id}")
def read_persona(persona: OwnPersona, user: CurrentUser, db: SessionDep) -> PersonaView:
    return view(db, user, persona)


@router.put("/{persona_id}")
def update_persona(
    payload: PersonaInput, persona: OwnPersona, user: CurrentUser, db: SessionDep
) -> PersonaView:
    apply(db, user, persona, payload)
    persona.updated_at = utc_now()
    return saved(db, user, persona)


@router.delete("/{persona_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_persona(persona: OwnPersona, db: SessionDep) -> None:
    delete_persona(db, persona)


@router.put("/{persona_id}/avatar")
def upload_avatar(
    payload: AvatarUpload, persona: OwnPersona, user: CurrentUser, db: SessionDep
) -> PersonaView:
    """A PNG, JPEG or WebP picture, cropped to a small square."""
    try:
        set_avatar(db, persona, decode(payload.data_base64))
    except AttachmentError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    return view(db, user, persona)


@router.delete("/{persona_id}/avatar")
def remove_avatar(persona: OwnPersona, user: CurrentUser, db: SessionDep) -> PersonaView:
    set_avatar(db, persona, None)
    return view(db, user, persona)


@router.get(
    "/{persona_id}/avatar",
    response_class=FileResponse,
    responses={200: {"content": {AVATAR_MIME: {}}, "description": "The picture"}},
)
def read_avatar(persona: OwnPersona) -> FileResponse:
    path = avatar_path(persona)
    if path is None or not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("attachments.image_not_found"))
    return FileResponse(
        path,
        media_type=AVATAR_MIME,
        headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"},
    )
