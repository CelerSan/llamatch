"""The logged-in user's workspaces (step 40). Another user's workspace always answers 404."""

import re
from datetime import datetime
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, field_validator
from starlette.background import BackgroundTask

from llamatch.api.chat import ModelChoice, check_model_id, usable_provider
from llamatch.api.model_settings import check_prompt
from llamatch.api.tools import AllowedTools, check_known
from llamatch.attachments import remove_unused_files
from llamatch.auth import CurrentUser, SessionDep
from llamatch.documents import remove_unused_documents
from llamatch.export import file_name
from llamatch.i18n import t
from llamatch.imports import work_folder
from llamatch.models import Workspace, utc_now
from llamatch.personas import default_persona, find_persona, offered_in, remove_unused_avatars
from llamatch.tools.approval import ToolMode
from llamatch.workspace_export import NotReadyError, write_workspace
from llamatch.workspaces import (
    DEFAULT_ICON,
    allowed_tools,
    chosen_switches,
    conversation_counts,
    delete_workspace,
    find_workspace,
    own_tool_modes,
    set_allowed_tools,
    set_own_tool_modes,
    set_switches,
    user_workspaces,
)

router = APIRouter(prefix="/workspaces", tags=["workspaces"])

ICON = re.compile(r"[a-z0-9-]{1,40}")  # name of a Lucide icon


def check_name(v: str) -> str:
    v = v.strip()
    if not v or len(v) > 100:
        raise ValueError(t("workspaces.name_required"))
    return v


def check_icon(v: str) -> str:
    if not ICON.fullmatch(v):
        raise ValueError(t("workspaces.invalid_icon"))
    return v


class DefaultModel(BaseModel):
    provider_id: int
    model: str

    _model = field_validator("model")(check_model_id)


class Switches(BaseModel):
    """« Outils » panel of a new conversation (step 41)."""

    artifacts: bool = True
    visuals: bool = True
    cards: bool = True
    documents: bool = True
    mcp: bool = True


class SwitchesUpdate(BaseModel):
    """Omitted: unchanged."""

    artifacts: bool | None = None
    visuals: bool | None = None
    cards: bool | None = None
    documents: bool | None = None
    mcp: bool | None = None


class WorkspaceCreate(BaseModel):
    name: str
    icon: str = DEFAULT_ICON
    # Added to the system prompt of all its conversations, after the model's own.
    instructions: str | None = None
    default_model: DefaultModel | None = None

    _name = field_validator("name")(check_name)
    _icon = field_validator("icon")(check_icon)
    _instructions = field_validator("instructions")(check_prompt)


class WorkspaceUpdate(BaseModel):
    """Omitted fields are unchanged. Null removes the instructions, the default model or persona.
    tool_modes: only the tools to change; null gives one back its general mode.
    allowed_tools: the whole list; null allows every tool (step 60)."""

    name: str | None = None
    icon: str | None = None
    instructions: str | None = None
    default_model: DefaultModel | None = None
    default_persona_id: str | None = None  # null: none (step 42)
    switches: SwitchesUpdate | None = None
    tool_modes: dict[str, ToolMode | None] | None = None
    allowed_tools: AllowedTools = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: str | None) -> str | None:
        return None if v is None else check_name(v)

    @field_validator("icon")
    @classmethod
    def _icon(cls, v: str | None) -> str | None:
        return None if v is None else check_icon(v)

    _instructions = field_validator("instructions")(check_prompt)


class WorkspaceView(BaseModel):
    id: str  # the public id, never the internal number
    name: str
    icon: str
    instructions: str | None
    default_model: DefaultModel | None
    default_persona_id: str | None  # answers in its new conversations (step 42)
    switches: Switches
    tool_modes: dict[str, ToolMode]  # only those that replace the general mode
    allowed_tools: list[str] | None  # null: all of them
    conversation_count: int
    created_at: datetime
    updated_at: datetime


def view(db: SessionDep, w: Workspace, conversations: int) -> WorkspaceView:
    persona = default_persona(db, w)
    chosen = w.default_provider_id is not None and w.default_model is not None
    return WorkspaceView(
        id=w.public_id,
        name=w.name,
        icon=w.icon,
        instructions=w.instructions,
        default_model=(
            DefaultModel(provider_id=w.default_provider_id, model=w.default_model)
            if chosen
            else None
        ),
        default_persona_id=persona.public_id if persona else None,
        switches=Switches(**chosen_switches(w)),
        tool_modes=own_tool_modes(w),
        allowed_tools=allowed_tools(w),
        conversation_count=conversations,
        created_at=w.created_at,
        updated_at=w.updated_at,
    )


def get_own_workspace(workspace_id: str, user: CurrentUser, db: SessionDep) -> Workspace:
    workspace = find_workspace(db, user.id, workspace_id)
    if workspace is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("workspaces.not_found"))
    return workspace


OwnWorkspace = Annotated[Workspace, Depends(get_own_workspace)]


def set_default_model(
    db: SessionDep, user: CurrentUser, workspace: Workspace, choice: DefaultModel | None
) -> None:
    if choice is not None:  # same rules as for sending a message: 422 or 403
        usable_provider(db, user, ModelChoice(provider_id=choice.provider_id, model=choice.model))
    workspace.default_provider_id = choice.provider_id if choice else None
    workspace.default_model = choice.model if choice else None


def set_default_persona(db: SessionDep, workspace: Workspace, public_id: str | None) -> None:
    persona = None
    if public_id is not None:
        persona = find_persona(db, workspace.user_id, public_id)
        if persona is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, t("personas.not_found"))
        if not offered_in(persona, workspace.id):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, t("personas.other_workspace")
            )
    workspace.default_persona_id = persona.id if persona else None


def change_tool_modes(
    db: SessionDep, workspace: Workspace, changes: dict[str, ToolMode | None]
) -> None:
    check_known(db, (name for name, mode in changes.items() if mode is not None))
    set_own_tool_modes(workspace, changes)


def saved(db: SessionDep, workspace: Workspace) -> WorkspaceView:
    db.add(workspace)
    db.commit()
    db.refresh(workspace)
    return view(db, workspace, conversation_counts(db, workspace.user_id).get(workspace.id, 0))


@router.get("")
def list_workspaces(user: CurrentUser, db: SessionDep) -> list[WorkspaceView]:
    """Oldest first: « Personnel » comes first."""
    counts = conversation_counts(db, user.id)
    return [view(db, w, counts.get(w.id, 0)) for w in user_workspaces(db, user.id)]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_workspace(payload: WorkspaceCreate, user: CurrentUser, db: SessionDep) -> WorkspaceView:
    workspace = Workspace(
        user_id=user.id, name=payload.name, icon=payload.icon, instructions=payload.instructions
    )
    set_default_model(db, user, workspace, payload.default_model)
    return saved(db, workspace)


@router.get("/{workspace_id}")
def read_workspace(workspace: OwnWorkspace, db: SessionDep) -> WorkspaceView:
    return view(db, workspace, conversation_counts(db, workspace.user_id).get(workspace.id, 0))


@router.patch("/{workspace_id}")
def update_workspace(
    payload: WorkspaceUpdate, workspace: OwnWorkspace, user: CurrentUser, db: SessionDep
) -> WorkspaceView:
    changed = payload.model_fields_set
    if payload.name is not None:
        workspace.name = payload.name
    if payload.icon is not None:
        workspace.icon = payload.icon
    if "instructions" in changed:
        workspace.instructions = payload.instructions
    if "default_model" in changed:
        set_default_model(db, user, workspace, payload.default_model)
    if "default_persona_id" in changed:
        set_default_persona(db, workspace, payload.default_persona_id)
    if payload.switches is not None:
        set_switches(workspace, payload.switches.model_dump(exclude_none=True))
    if payload.tool_modes is not None:
        change_tool_modes(db, workspace, payload.tool_modes)
    if "allowed_tools" in changed:
        check_known(db, payload.allowed_tools or [], allowed_tools(workspace) or [])
        set_allowed_tools(workspace, payload.allowed_tools)
    workspace.updated_at = utc_now()
    return saved(db, workspace)


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_workspace(
    workspace: OwnWorkspace,
    db: SessionDep,
    confirm: Annotated[
        bool, Query(description="Must be true: its conversations are deleted too")
    ] = False,
) -> None:
    if not confirm:
        count = conversation_counts(db, workspace.user_id).get(workspace.id, 0)
        raise HTTPException(status.HTTP_409_CONFLICT, t("workspaces.confirm_delete", count=count))
    if not delete_workspace(db, workspace):
        raise HTTPException(status.HTTP_409_CONFLICT, t("workspaces.cannot_delete_last"))
    remove_unused_files(db)
    remove_unused_avatars(db)
    remove_unused_documents(db)


@router.get(
    "/{workspace_id}/export",
    response_class=FileResponse,
    responses={200: {"content": {"application/zip": {}}, "description": "The file to download"}},
)
def export_workspace(workspace: OwnWorkspace, db: SessionDep) -> FileResponse:
    """The whole workspace as a ZIP archive (workspace_format.py), without any key. 409 while a
    document is still being read."""
    folder = work_folder()
    try:
        target = Path(folder.name) / "workspace.zip"
        write_workspace(db, workspace, target)
    except NotReadyError as exc:
        folder.cleanup()
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    except BaseException:
        folder.cleanup()
        raise
    return FileResponse(
        target,
        media_type="application/zip",
        filename=file_name(workspace.name, "zip", "workspace"),
        background=BackgroundTask(folder.cleanup),
    )
