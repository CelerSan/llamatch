"""Commands (step 62): instructions a user saved, called by starting a message with "/name".

A command acts on one message only: its instructions are sent with that question, and no longer
with the next ones. They are kept with the message (metadata "command"), so changing or deleting
the command changes no past question, and an answer written again uses the same instructions.
A command gives no right: tools stay allowed and approved as everywhere (llamatch/tools)."""

import re
from typing import Any

from sqlmodel import Session, col, select

from llamatch.i18n import t
from llamatch.models import Command, Message

NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
# "/name" at the very start, alone or followed by a space: "/home/me" is not a call.
CALL = re.compile(r"\s*/([A-Za-z0-9][A-Za-z0-9-]{0,39})(?=\s|$)")


def user_commands(db: Session, user_id: int) -> list[Command]:
    """By name."""
    query = select(Command).where(Command.user_id == user_id).order_by(col(Command.name))
    return list(db.exec(query).all())


def find_command(db: Session, user_id: int, public_id: str) -> Command | None:
    return db.exec(
        select(Command).where(Command.public_id == public_id, Command.user_id == user_id)
    ).first()


def called(db: Session, user_id: int, content: str) -> dict[str, str] | None:
    """What to keep with a message that calls one of the user's commands. None: it calls none
    (an unknown "/word" is ordinary text)."""
    match = CALL.match(content)
    if match is None:
        return None
    command = db.exec(
        select(Command).where(Command.user_id == user_id, Command.name == match[1].lower())
    ).first()
    return {"name": command.name, "instructions": command.instructions} if command else None


def command_of(message: Message) -> dict[str, Any] | None:
    stored = (message.meta or {}).get("command")
    if not isinstance(stored, dict):
        return None
    if not all(isinstance(stored.get(key), str) for key in ("name", "instructions")):
        return None
    return stored


def typed_text(message: Message) -> str:
    """The text without the "/name" of its command; the whole text when nothing follows it."""
    if command_of(message) is None:
        return message.content
    return CALL.sub("", message.content, count=1).strip() or message.content


def asked_text(message: Message) -> str:
    """All that is asked: the instructions of its command, then the text."""
    command = command_of(message)
    if command is None:
        return message.content
    return f"{command['instructions']}\n\n{typed_text(message)}"


def for_model(message: Message, before: Message | None = None) -> str:
    """The question being answered, as the model receives it. `before`: the question before it.

    After a command, the model is told that it is over: it would otherwise go on imitating its
    last answer. Measured with a 35B model and a command that sets a style: 12 next answers out
    of 18 kept the style without this note, none with it."""
    command = command_of(message)
    last = command_of(before) if before is not None else None
    parts = []
    if last is not None and last.get("name") != (command or {}).get("name"):
        parts.append(t("commands.over", name=last.get("name", "")))
    if command is None:
        parts.append(message.content)
    else:
        parts.append(f"{t('commands.for_model', name=command['name'])}\n{command['instructions']}")
        parts.append(CALL.sub("", message.content, count=1).strip())
    return "\n\n".join(p for p in parts if p)
