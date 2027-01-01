"""MCP servers in Llamatch (step 32c): their secrets, their tools in the tool registry, their
error journal, and the import of a `mcpServers` configuration (Claude Desktop format).

A server's tools are offered to the model as `mcp_<server>_<tool>` (OpenAI names: letters,
digits, _ and -, 64 characters at most). They follow the approval modes of step 32b
(« sur confirmation » by default) and run only in conversations whose « Outils MCP » switch is
on. Only HTTP servers are used here; stdio servers (`command`) are kept but not supported."""

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Engine
from sqlmodel import Session, col, select

from llamatch import mcp_client
from llamatch.crypto import SecretBox
from llamatch.i18n import t
from llamatch.models import McpServer, utc_now
from llamatch.tools import Tool, ToolError

MAX_ERRORS = 10


@dataclass(frozen=True)
class Secrets:
    headers: dict[str, str]
    env: dict[str, str]


def read_secrets(server: McpServer, box: SecretBox) -> Secrets:
    if not server.secrets:
        return Secrets({}, {})
    try:
        data = json.loads(box.decrypt(server.secrets))
    except Exception:  # key changed or damaged value: used without secrets, said in errors
        return Secrets({}, {})
    headers = data.get("headers") if isinstance(data, dict) else None
    env = data.get("env") if isinstance(data, dict) else None
    return Secrets(
        {str(k): str(v) for k, v in (headers or {}).items()},
        {str(k): str(v) for k, v in (env or {}).items()},
    )


def write_secrets(server: McpServer, box: SecretBox, secrets: Secrets) -> None:
    if not secrets.headers and not secrets.env:
        server.secrets = None
        return
    server.secrets = box.encrypt(json.dumps({"headers": secrets.headers, "env": secrets.env}))


def slug(name: str) -> str:
    """Server name as it appears in tool names: lowercase letters and digits, joined by _."""
    words = re.findall(r"[a-z0-9]+", name.lower().encode("ascii", "ignore").decode())
    return "_".join(words)[:20] or "serveur"


def tool_name(server: McpServer, tool: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]", "_", tool)
    return f"mcp_{slug(server.name)}_{clean}"[:64]


def is_http(server: McpServer) -> bool:
    return bool(server.url) and not server.command


def usable_tools(server: McpServer) -> list[dict[str, Any]]:
    """The tools of an enabled HTTP server that an administrator did not turn off."""
    if not server.enabled or not is_http(server) or not server.detected_transport:
        return []
    off = set(server.disabled_tools or [])
    return [tool for tool in server.tools or [] if tool.get("name") not in off]


def record_error(engine: Engine, server_id: int, message: str) -> None:
    with Session(engine) as db:
        server = db.get(McpServer, server_id)
        if server is None:
            return
        entry = {"at": datetime.now(UTC).isoformat(timespec="seconds"), "message": message}
        server.errors = [entry, *(server.errors or [])][:MAX_ERRORS]
        db.add(server)
        db.commit()


@dataclass(frozen=True)
class McpLimits:
    timeout: float
    max_response_chars: int


def registry_tools(db: Session, box: SecretBox, engine: Engine, limits: McpLimits) -> list[Tool]:
    """The MCP tools offered to the model, ready for the registry."""
    servers = db.exec(select(McpServer).order_by(col(McpServer.id))).all()
    tools: list[Tool] = []
    seen: set[str] = set()
    for server in servers:
        for entry in usable_tools(server):
            name = tool_name(server, entry["name"])
            if name in seen:
                continue
            seen.add(name)
            tools.append(
                Tool(
                    name=name,
                    description=f"[Serveur MCP « {server.name} »] {entry.get('description', '')}",
                    parameters=entry.get("input_schema") or {"type": "object"},
                    run=caller(server, entry["name"], box, engine, limits),
                    category="mcp",
                )
            )
    return tools


def caller(server: McpServer, remote_name: str, box: SecretBox, engine: Engine, limits: McpLimits):
    server_id, server_name = server.id or 0, server.name
    transport, url = server.detected_transport or "", server.detected_url or server.url or ""
    headers = read_secrets(server, box).headers

    async def run(arguments: dict[str, Any]) -> str:
        try:
            failed, text = await mcp_client.call_tool(
                transport,
                url,
                headers,
                remote_name,
                arguments,
                timeout=limits.timeout,
                max_chars=limits.max_response_chars,
            )
        except Exception as exc:
            reason = mcp_client.describe(exc)
            record_error(engine, server_id, t("mcp.call_journal", tool=remote_name, reason=reason))
            raise ToolError(t("mcp.call_failed", server=server_name, reason=reason)) from exc
        if failed:
            raise ToolError(t("mcp.server_error", server=server_name, text=text[:2000]))
        return text

    return run


# --- import of a `mcpServers` configuration -----------------------------------------------


@dataclass(frozen=True)
class Imported:
    name: str
    url: str | None
    transport: str
    command: str | None
    args: list[str]
    secrets: Secrets


def parse_import(text: str) -> list[Imported]:
    """Reads {"mcpServers": {"name": {"url": …, "headers": {…}} | {"command": …, "args": […],
    "env": {…}}}}. Raises ValueError (French message) when the text is not such a file."""
    try:
        data = json.loads(text)
    except ValueError as exc:
        raise ValueError(t("mcp.import_not_json")) from exc
    servers = data.get("mcpServers") if isinstance(data, dict) else None
    if not isinstance(servers, dict) or not servers:
        raise ValueError(t("mcp.import_no_servers"))
    found: list[Imported] = []
    for name, entry in servers.items():
        if not isinstance(entry, dict) or not str(name).strip():
            continue
        url = entry.get("url") or entry.get("serverUrl")
        command = entry.get("command")
        kind = str(entry.get("type") or entry.get("transport") or "").lower()
        transport = {
            "sse": "sse",
            "http": "streamable_http",
            "streamable-http": "streamable_http",
            "streamable_http": "streamable_http",
        }.get(kind, "auto")
        headers = entry.get("headers") if isinstance(entry.get("headers"), dict) else {}
        env = entry.get("env") if isinstance(entry.get("env"), dict) else {}
        args = [str(a) for a in entry.get("args") or [] if isinstance(a, str | int | float)]
        if isinstance(url, str) and url.startswith(("http://", "https://")):
            found.append(
                Imported(
                    str(name)[:60],
                    url[:2000],
                    transport,
                    None,
                    [],
                    Secrets({str(k): str(v) for k, v in headers.items()}, {}),
                )
            )
        elif isinstance(command, str) and command:
            found.append(
                Imported(
                    str(name)[:60],
                    None,
                    "auto",
                    command[:500],
                    args,
                    Secrets({}, {str(k): str(v) for k, v in env.items()}),
                )
            )
    if not found:
        raise ValueError(t("mcp.import_nothing_usable"))
    return found


def touch(server: McpServer) -> None:
    server.updated_at = utc_now()
