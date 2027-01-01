"""Tools (step 32b): the user's decision on a call waiting for approval, and the modes of the
tools (Administration > Outils, administrators only)."""

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import AfterValidator, BaseModel
from sqlmodel import col, select

from llamatch.artifact_guides import guide_tool
from llamatch.auth import CurrentUser, SessionDep, require_admin
from llamatch.cards import card_tool
from llamatch.document_sources import search_tool
from llamatch.i18n import t
from llamatch.mcp_servers import tool_name, usable_tools
from llamatch.models import McpServer
from llamatch.tools.approval import Decision, ToolMode, default_mode, set_tool_mode, tool_modes
from llamatch.tools.builtin import builtin_tools

router = APIRouter(prefix="/tool-calls", tags=["tools"])
catalog_router = APIRouter(prefix="/tools", tags=["tools"])
admin_router = APIRouter(
    prefix="/admin/tools", tags=["admin"], dependencies=[Depends(require_admin)]
)


def check_allowed(v: list[str] | None) -> list[str] | None:
    """Kept sorted, without duplicates. Null: every tool; empty: none."""
    if v is None:
        return None
    if len(v) > 500 or any(not name or len(name) > 64 for name in v):
        raise ValueError(t("model_settings.invalid_tools"))
    return sorted(set(v))


AllowedTools = Annotated[list[str] | None, AfterValidator(check_allowed)]


class DecisionIn(BaseModel):
    decision: Decision


@router.post("/{approval_id}/decision", status_code=status.HTTP_204_NO_CONTENT)
async def decide(
    approval_id: str, payload: DecisionIn, user: CurrentUser, request: Request
) -> Response:
    """Allows or refuses a call waiting in one of the user's answers. Unknown, already
    decided, or another user's: 404 (nothing tells them apart)."""
    if not request.app.state.approvals.decide(approval_id, user.id, payload.decision):
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("tools.approval_not_found"))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


class ToolInfo(BaseModel):
    name: str
    description: str
    category: str
    group: str
    label: str
    mode: ToolMode  # the general one, that a workspace may replace (step 41)


@catalog_router.get("")
def usable_tools_list(user: CurrentUser, db: SessionDep) -> list[ToolInfo]:
    """The tools a model can be given (not forbidden), for the « Outils » choice of the model's
    quick settings and for the workspace settings. No address or secret of an MCP server, only
    its tools."""
    modes = tool_modes(db)
    return [
        ToolInfo(
            name=tool.name,
            description=tool.description,
            category=tool.category,
            group=tool.group,
            label=tool.label,
            mode=modes.get(tool.name, default_mode(tool.name)),
        )
        for tool in all_tools(db)
        if modes.get(tool.name) != ToolMode.FORBIDDEN
    ]


class ToolView(BaseModel):
    name: str
    description: str
    category: str
    group: str
    label: str
    mode: ToolMode


class ModeIn(BaseModel):
    mode: ToolMode


GROUPS = (
    "browser",
    "demo",
    "artifacts",
    "cards",
    "documents",
)  # translated: tools.groups.<category>


@dataclass(frozen=True)
class Found:
    name: str
    description: str
    category: str  # browser | demo | artifacts | mcp
    group: str  # shown as a heading in the lists: "Navigateur", "MCP · <serveur>"…
    label: str  # short name for people (an MCP tool without its mcp_<serveur>_ prefix)


def all_tools(db: SessionDep) -> list[Found]:
    """Every tool, in display order: built-in, then each MCP server's (step 32c). (The custom
    tools of step 32d were removed: advanced tools go through MCP servers.)"""
    found = [
        Found(
            tool.name,
            tool.description,
            tool.category,
            t(f"tools.groups.{tool.category}") if tool.category in GROUPS else tool.category,
            tool.name,
        )
        for tool in [*builtin_tools().tools.values(), guide_tool(), card_tool(), search_tool()]
    ]
    for server in db.exec(select(McpServer).order_by(col(McpServer.name))).all():
        for tool in usable_tools(server):
            found.append(
                Found(
                    tool_name(server, tool["name"]),
                    tool.get("description", ""),
                    "mcp",
                    f"MCP · {server.name}",
                    tool["name"],
                )
            )
    return found


def check_known(db: SessionDep, names: Iterable[str], stored: Iterable[str] = ()) -> None:
    """422 for a tool that does not exist. Those already stored are kept: an MCP server that is
    off or removed today must not prevent other changes."""
    unknown = set(names) - set(stored)
    if unknown and unknown - {tool.name for tool in all_tools(db)}:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("tools.not_found"))


def tool_views(db: SessionDep) -> list[ToolView]:
    modes = tool_modes(db)
    return [
        ToolView(
            name=tool.name,
            description=tool.description,
            category=tool.category,
            group=tool.group,
            label=tool.label,
            mode=modes.get(tool.name, default_mode(tool.name)),
        )
        for tool in all_tools(db)
    ]


@admin_router.get("")
def list_tools(db: SessionDep) -> list[ToolView]:
    return tool_views(db)


@admin_router.put("/{name}")
def set_mode(name: str, payload: ModeIn, db: SessionDep) -> ToolView:
    if name not in {tool.name for tool in all_tools(db)}:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("tools.not_found"))
    set_tool_mode(db, name, payload.mode)
    return next(tool for tool in tool_views(db) if tool.name == name)
