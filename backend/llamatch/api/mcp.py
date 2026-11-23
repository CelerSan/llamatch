"""MCP servers (step 32c). Administrators only (/api/admin/mcp…): addresses, headers and
environment variables are never shown to a user, and header values never sent back to anyone
(only their names). Users only learn whether MCP tools exist (/api/mcp/available), to show the
« Outils MCP » switch."""

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlmodel import Session, col, select

from llamatch import mcp_client, net_guard
from llamatch.auth import CurrentUser, SessionDep, require_admin
from llamatch.config import get_settings
from llamatch.i18n import t
from llamatch.mcp_servers import (
    Secrets,
    is_http,
    parse_import,
    read_secrets,
    record_error,
    tool_name,
    touch,
    usable_tools,
    write_secrets,
)
from llamatch.models import McpServer, utc_now

router = APIRouter(prefix="/mcp", tags=["mcp"])
admin_router = APIRouter(prefix="/admin/mcp", tags=["admin"], dependencies=[Depends(require_admin)])

CHOICES = ("auto", *mcp_client.TRANSPORTS)


class McpToolView(BaseModel):
    name: str  # as the server names it
    model_name: str  # as the model sees it: mcp_<server>_<tool>
    description: str
    enabled: bool


class McpServerView(BaseModel):
    id: int
    name: str
    kind: str  # "http" | "stdio" (stdio: usable at step 59)
    transport: str
    url: str | None
    command: str | None
    args: list[str]
    header_names: list[str]  # values are never sent back
    env_names: list[str]
    enabled: bool
    detected_transport: str | None
    detected_path: str | None
    tools: list[McpToolView]
    errors: list[dict[str, Any]]
    tools_updated_at: datetime | None


def view(server: McpServer, request: Request) -> McpServerView:
    secrets = read_secrets(server, request.app.state.secret_box)
    off = set(server.disabled_tools or [])
    return McpServerView(
        id=server.id or 0,
        name=server.name,
        kind="http" if is_http(server) else "stdio",
        transport=server.transport,
        url=server.url,
        command=server.command,
        args=server.args or [],
        header_names=sorted(secrets.headers),
        env_names=sorted(secrets.env),
        enabled=server.enabled,
        detected_transport=server.detected_transport,
        detected_path=mcp_client.where(server.detected_url) if server.detected_url else None,
        tools=[
            McpToolView(
                name=tool["name"],
                model_name=tool_name(server, tool["name"]),
                description=tool.get("description", ""),
                enabled=tool["name"] not in off,
            )
            for tool in server.tools or []
        ],
        errors=server.errors or [],
        tools_updated_at=server.tools_updated_at,
    )


def check_url(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value.startswith(("http://", "https://")) or len(value) > 2000:
        raise ValueError(t("mcp.invalid_address"))
    net_guard.check_url(value)  # step 33b: metadata addresses… (see net_guard.py)
    return value


class McpServerIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    transport: str = "auto"
    url: str
    # null on an update: keep the saved headers; {}: remove them.
    headers: dict[str, str] | None = None
    enabled: bool = True

    _url = field_validator("url")(check_url)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError(t("mcp.empty_name"))
        return v

    @field_validator("transport")
    @classmethod
    def _transport(cls, v: str) -> str:
        if v not in CHOICES:
            raise ValueError(t("mcp.unknown_transport"))
        return v

    @field_validator("headers")
    @classmethod
    def _headers(cls, v: dict[str, str] | None) -> dict[str, str] | None:
        if v is None:
            return None
        clean = {k.strip(): val for k, val in v.items() if k.strip()}
        for key, value in clean.items():
            if any(c in key + value for c in "\r\n") or len(key) > 100 or len(value) > 4000:
                raise ValueError(t("mcp.invalid_header", name=key))
        return clean


def get_server(db: Session, server_id: int) -> McpServer:
    server = db.get(McpServer, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("mcp.not_found"))
    return server


def unique_name(db: Session, name: str, server_id: int | None = None) -> None:
    other = db.exec(select(McpServer).where(McpServer.name == name)).first()
    if other is not None and other.id != server_id:
        raise HTTPException(status.HTTP_409_CONFLICT, t("mcp.name_taken", name=name))


@router.get("/available")
def available(user: CurrentUser, db: SessionDep) -> dict[str, bool]:
    """Whether MCP tools can be offered (to show the « Outils MCP » switch)."""
    servers = db.exec(select(McpServer)).all()
    return {"available": any(usable_tools(s) for s in servers)}


@admin_router.get("")
def list_servers(request: Request, db: SessionDep) -> list[McpServerView]:
    servers = db.exec(select(McpServer).order_by(col(McpServer.name))).all()
    return [view(s, request) for s in servers]


@admin_router.post("", status_code=status.HTTP_201_CREATED)
def create_server(payload: McpServerIn, request: Request, db: SessionDep) -> McpServerView:
    unique_name(db, payload.name)
    server = McpServer(
        name=payload.name, transport=payload.transport, url=payload.url, enabled=payload.enabled
    )
    write_secrets(server, request.app.state.secret_box, Secrets(payload.headers or {}, {}))
    db.add(server)
    db.commit()
    db.refresh(server)
    return view(server, request)


@admin_router.put("/{server_id}")
def update_server(
    server_id: int, payload: McpServerIn, request: Request, db: SessionDep
) -> McpServerView:
    server = get_server(db, server_id)
    unique_name(db, payload.name, server_id)
    box = request.app.state.secret_box
    if (
        payload.headers is None
        and read_secrets(server, box).headers
        and net_guard.keeps_secret_elsewhere(server.url, payload.url)
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("addresses.new_server_needs_headers")
        )
    changed = server.url != payload.url or server.transport != payload.transport
    server.name, server.transport, server.url = payload.name, payload.transport, payload.url
    server.enabled = payload.enabled
    server.command = None  # editing makes it an HTTP server
    if payload.headers is not None:
        write_secrets(server, box, Secrets(payload.headers, read_secrets(server, box).env))
    if changed:  # the address or transport changed: test it again before using it
        server.detected_transport = server.detected_url = None
    touch(server)
    db.add(server)
    db.commit()
    db.refresh(server)
    return view(server, request)


@admin_router.delete("/{server_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_server(server_id: int, db: SessionDep) -> None:
    db.delete(get_server(db, server_id))
    db.commit()


class TestResult(BaseModel):
    ok: bool
    message: str
    server: McpServerView


@admin_router.post("/{server_id}/test")
async def test_server(server_id: int, request: Request, db: SessionDep) -> TestResult:
    """« Tester » / « Redétecter »: finds the transport (or uses the forced one), lists the
    tools and keeps them. Each try is short (a few seconds)."""
    server = get_server(db, server_id)
    if not is_http(server) or not server.url:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t("mcp.stdio_later"),
        )
    headers = read_secrets(server, request.app.state.secret_box).headers
    try:
        found = await mcp_client.detect(
            server.url, headers, server.transport, get_settings().mcp_detect_timeout
        )
    except mcp_client.McpError as exc:
        server.detected_transport = server.detected_url = None
        db.add(server)
        db.commit()
        record_error(request.app.state.engine, server_id, str(exc))
        db.refresh(server)
        return TestResult(ok=False, message=str(exc), server=view(server, request))
    server.detected_transport, server.detected_url = found.transport, found.url
    server.tools = [tool.as_dict() for tool in found.tools]
    server.tools_updated_at = utc_now()
    touch(server)
    db.add(server)
    db.commit()
    db.refresh(server)
    label = mcp_client.LABELS[found.transport]
    message = t(
        "mcp.connected",
        transport=label,
        path=mcp_client.where(found.url),
        count=len(found.tools),
    )
    return TestResult(ok=True, message=message, server=view(server, request))


class ToolSwitch(BaseModel):
    enabled: bool


@admin_router.put("/{server_id}/tools/{name}")
def switch_tool(
    server_id: int, name: str, payload: ToolSwitch, request: Request, db: SessionDep
) -> McpServerView:
    server = get_server(db, server_id)
    if name not in {tool["name"] for tool in server.tools or []}:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("tools.not_found"))
    off = set(server.disabled_tools or [])
    if payload.enabled:
        off.discard(name)
    else:
        off.add(name)
    server.disabled_tools = sorted(off)
    touch(server)
    db.add(server)
    db.commit()
    db.refresh(server)
    return view(server, request)


class ImportIn(BaseModel):
    config: str = Field(max_length=200_000)


class ImportResult(BaseModel):
    created: list[str]
    skipped: list[str]  # a server with that name already exists
    stdio: list[str]  # kept, usable at step 59


@admin_router.post("/import")
def import_servers(payload: ImportIn, request: Request, db: SessionDep) -> ImportResult:
    try:
        entries = parse_import(payload.config)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    result = ImportResult(created=[], skipped=[], stdio=[])
    box = request.app.state.secret_box
    for entry in entries:
        if db.exec(select(McpServer).where(McpServer.name == entry.name)).first():
            result.skipped.append(entry.name)
            continue
        server = McpServer(
            name=entry.name,
            transport=entry.transport,
            url=entry.url,
            command=entry.command,
            args=entry.args or None,
        )
        write_secrets(server, box, entry.secrets)
        db.add(server)
        db.commit()
        result.created.append(entry.name)
        if entry.command:
            result.stdio.append(entry.name)
    return result
