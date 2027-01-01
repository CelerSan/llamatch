"""Workspaces (step 40): each user's own spaces, grouping conversations and settings.

Every account has at least one, « Personnel », created with it (llamatch/users.py)."""

from sqlalchemy import delete
from sqlmodel import Session, col, func, select

from llamatch.i18n import t
from llamatch.models import Conversation, Workspace
from llamatch.tools.approval import ToolMode, read_allowed, read_modes

DEFAULT_ICON = "folder"  # name of a Lucide icon
PERSONAL_ICON = "user"
# Switches of the « Outils » panel a workspace sets for its new conversations (step 41).
SWITCHES = ("artifacts", "visuals", "cards", "documents", "mcp")


def chosen_switches(workspace: Workspace) -> dict[str, bool]:
    """The switches set in this workspace; those it never set are left out."""
    stored = (workspace.settings or {}).get("switches")
    stored = stored if isinstance(stored, dict) else {}
    return {name: stored[name] for name in SWITCHES if isinstance(stored.get(name), bool)}


def own_tool_modes(workspace: Workspace) -> dict[str, ToolMode]:
    """The approval modes replaced in this workspace (step 41)."""
    return read_modes((workspace.settings or {}).get("tool_modes"))


def allowed_tools(workspace: Workspace) -> list[str] | None:
    """The only tools offered in this workspace (step 60). None: all of them."""
    return read_allowed((workspace.settings or {}).get("allowed_tools"))


def set_allowed_tools(workspace: Workspace, names: list[str] | None) -> None:
    workspace.settings = {**(workspace.settings or {}), "allowed_tools": names}


def set_switches(workspace: Workspace, changes: dict[str, bool]) -> None:
    switches = {**chosen_switches(workspace), **changes}
    workspace.settings = {**(workspace.settings or {}), "switches": switches}


def set_own_tool_modes(workspace: Workspace, changes: dict[str, ToolMode | None]) -> None:
    """None: back to the general mode."""
    modes = {**own_tool_modes(workspace), **changes}
    kept = {name: mode.value for name, mode in modes.items() if mode is not None}
    workspace.settings = {**(workspace.settings or {}), "tool_modes": kept}


def personal_workspace(user_id: int) -> Workspace:
    """The first workspace of a new account (to be added to the session)."""
    return Workspace(user_id=user_id, name=t("workspaces.personal"), icon=PERSONAL_ICON)


def user_workspaces(db: Session, user_id: int) -> list[Workspace]:
    """Oldest first."""
    query = select(Workspace).where(Workspace.user_id == user_id).order_by(col(Workspace.id))
    return list(db.exec(query).all())


def find_workspace(db: Session, user_id: int, public_id: str) -> Workspace | None:
    return db.exec(
        select(Workspace).where(Workspace.public_id == public_id, Workspace.user_id == user_id)
    ).first()


def default_workspace(db: Session, user_id: int) -> Workspace:
    """Where a conversation goes when no workspace is named: the user's oldest one."""
    query = select(Workspace).where(Workspace.user_id == user_id).order_by(col(Workspace.id))
    return db.exec(query.limit(1)).one()


def conversation_counts(db: Session, user_id: int) -> dict[int, int]:
    rows = db.exec(
        select(Conversation.workspace_id, func.count())
        .where(Conversation.user_id == user_id)
        .group_by(col(Conversation.workspace_id))
    ).all()
    return dict(rows)


def delete_workspace(db: Session, workspace: Workspace) -> bool:
    """Deletes it with its conversations (ON DELETE CASCADE). False, and nothing deleted, when
    it is the user's last one: checked in the same statement, so that two requests at the same
    time cannot delete the last two."""
    others = (
        select(func.count()).select_from(Workspace).where(Workspace.user_id == workspace.user_id)
    )
    result = db.execute(
        delete(Workspace).where(col(Workspace.id) == workspace.id, others.scalar_subquery() > 1),
        execution_options={"synchronize_session": False},
    )
    db.commit()
    return result.rowcount == 1
