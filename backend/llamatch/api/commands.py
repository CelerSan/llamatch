"""The logged-in user's commands (step 62). Another user's command always answers 404."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, field_validator
from sqlalchemy.exc import IntegrityError

from llamatch.api.model_settings import check_prompt
from llamatch.auth import CurrentUser, SessionDep
from llamatch.commands import NAME, find_command, user_commands
from llamatch.i18n import t
from llamatch.models import Command, utc_now

router = APIRouter(prefix="/commands", tags=["commands"])

MAX_COMMANDS = 200  # per user
MAX_DESCRIPTION = 200  # characters


class CommandInput(BaseModel):
    """Every field, each time."""

    name: str
    description: str = ""
    instructions: str

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not NAME.fullmatch(v):
            raise ValueError(t("commands.invalid_name"))
        return v

    @field_validator("description")
    @classmethod
    def _description(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) > MAX_DESCRIPTION:
            raise ValueError(t("commands.description_too_long", max=MAX_DESCRIPTION))
        return v

    @field_validator("instructions")
    @classmethod
    def _instructions(cls, v: str) -> str:
        checked = check_prompt(v)
        if checked is None:
            raise ValueError(t("commands.instructions_required"))
        return checked


class CommandView(BaseModel):
    id: str  # the public id, never the internal number
    name: str
    description: str
    instructions: str
    created_at: datetime
    updated_at: datetime


def view(c: Command) -> CommandView:
    return CommandView(
        id=c.public_id,
        name=c.name,
        description=c.description,
        instructions=c.instructions,
        created_at=c.created_at,
        updated_at=c.updated_at,
    )


def get_own_command(command_id: str, user: CurrentUser, db: SessionDep) -> Command:
    command = find_command(db, user.id, command_id)
    if command is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("commands.not_found"))
    return command


OwnCommand = Annotated[Command, Depends(get_own_command)]


def saved(db: SessionDep, command: Command, payload: CommandInput) -> CommandView:
    command.name = payload.name
    command.description = payload.description
    command.instructions = payload.instructions
    db.add(command)
    try:
        db.commit()
    except IntegrityError as exc:  # the name is unique for each user
        db.rollback()
        detail = t("commands.name_taken", name=payload.name)
        raise HTTPException(status.HTTP_409_CONFLICT, detail) from exc
    db.refresh(command)
    return view(command)


@router.get("")
def list_commands(user: CurrentUser, db: SessionDep) -> list[CommandView]:
    """By name."""
    return [view(c) for c in user_commands(db, user.id)]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_command(payload: CommandInput, user: CurrentUser, db: SessionDep) -> CommandView:
    if len(user_commands(db, user.id)) >= MAX_COMMANDS:
        raise HTTPException(status.HTTP_409_CONFLICT, t("commands.limit_reached", max=MAX_COMMANDS))
    return saved(db, Command(user_id=user.id, name=payload.name), payload)


@router.put("/{command_id}")
def update_command(payload: CommandInput, command: OwnCommand, db: SessionDep) -> CommandView:
    """Past messages keep the instructions they were sent with."""
    command.updated_at = utc_now()
    return saved(db, command, payload)


@router.delete("/{command_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_command(command: OwnCommand, db: SessionDep) -> None:
    db.delete(command)
    db.commit()
