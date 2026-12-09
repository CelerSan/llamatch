"""Approval of tool calls (step 32b).

Each tool has a mode, chosen in Administration > Outils (app_settings "tool_modes"):
- "auto": runs without asking;
- "confirm" (default, for every tool but those of AUTO_BY_DEFAULT): the answer waits until
  the user allows or refuses;
- "forbidden": never offered to the model.
In a conversation, « Toujours autoriser dans cette conversation » skips the question for that
tool (conversations.allowed_tools).

Waiting calls live in memory (ApprovalBroker): Llamatch runs as one process. A decision can
only come from the conversation's owner; anyone else gets the same answer as for an unknown
call (404)."""

import asyncio
import secrets
from dataclasses import dataclass, field
from enum import StrEnum

from sqlmodel import Session

from llamatch.app_settings import get_setting, set_setting


class ToolMode(StrEnum):
    AUTO = "auto"
    CONFIRM = "confirm"
    FORBIDDEN = "forbidden"


DEFAULT_MODE = ToolMode.CONFIRM

# Tools that run without asking unless an administrator says otherwise: they only read
# Llamatch's own text (step 36, the artifact guides).
AUTO_BY_DEFAULT = frozenset({"read_artifact_guide", "show_card"})  # step 39a: only shows


def default_mode(name: str) -> ToolMode:
    return ToolMode.AUTO if name in AUTO_BY_DEFAULT else DEFAULT_MODE


class Decision(StrEnum):
    ALLOW = "allow"
    DENY = "deny"
    ALLOW_CONVERSATION = "allow_conversation"


def tool_modes(session: Session) -> dict[str, ToolMode]:
    found = get_setting(session, "tool_modes")
    if not isinstance(found, dict):
        return {}
    modes = {}
    for name, mode in found.items():
        if isinstance(name, str) and mode in ToolMode._value2member_map_:
            modes[name] = ToolMode(mode)
    return modes


def set_tool_mode(session: Session, name: str, mode: ToolMode) -> None:
    modes = {k: v.value for k, v in tool_modes(session).items()}
    if mode == default_mode(name):
        modes.pop(name, None)
    else:
        modes[name] = mode.value
    set_setting(session, "tool_modes", modes)


@dataclass
class Pending:
    user_id: int
    conversation_id: int
    tool: str
    loop: asyncio.AbstractEventLoop
    future: asyncio.Future[Decision]


@dataclass
class ApprovalBroker:
    pending: dict[str, Pending] = field(default_factory=dict)

    def open(self, user_id: int, conversation_id: int, tool: str) -> tuple[str, Pending]:
        loop = asyncio.get_running_loop()
        approval_id = secrets.token_urlsafe(16)
        waiting = Pending(user_id, conversation_id, tool, loop, loop.create_future())
        self.pending[approval_id] = waiting
        return approval_id, waiting

    def decide(self, approval_id: str, user_id: int, decision: Decision) -> bool:
        """False when the call is unknown, already decided, or someone else's."""
        waiting = self.pending.get(approval_id)
        if waiting is None or waiting.user_id != user_id or waiting.future.done():
            return False

        def settle() -> None:
            if not waiting.future.done():
                waiting.future.set_result(decision)

        waiting.loop.call_soon_threadsafe(settle)
        return True

    def close(self, approval_id: str) -> None:
        waiting = self.pending.pop(approval_id, None)
        if waiting is not None and not waiting.future.done():
            waiting.future.cancel()
