"""Talking to MCP servers over HTTP (step 32c), with the official SDK `mcp`.

Two transports: Streamable HTTP (the current one) and SSE (older, still common). In
"automatic" mode the transport is found by trying (detect()): each try has a short time limit,
and a failure lists what was tried. A connection is opened for each use (listing the tools,
calling one): simple, and nothing stays open between two answers.

Everything a server sends is untrusted: tool names are cleaned, descriptions and schemas
limited in size, results limited and handed to the model as data (llamatch.tools.framed). The
SDK's HTTP logs are silenced: an address may carry a secret."""

import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import anyio
import httpx2
from jsonschema import Draft202012Validator, SchemaError
from mcp.client.session import ClientSession
from mcp.client.sse import sse_client
from mcp.client.streamable_http import streamable_http_client

from llamatch.i18n import t
from llamatch.net_guard import GuardedTransport2, unreachable_message

for noisy in ("httpx2", "httpx", "mcp", "mcp.client"):
    logging.getLogger(noisy).setLevel(logging.WARNING)

STREAMABLE_HTTP = "streamable_http"
SSE = "sse"
TRANSPORTS = (STREAMABLE_HTTP, SSE)
LABELS = {STREAMABLE_HTTP: "Streamable HTTP", SSE: "SSE"}

MAX_TOOLS = 100
MAX_DESCRIPTION = 1_000
MAX_SCHEMA = 20_000  # characters of JSON


class McpError(Exception):
    """The server could not be used (message in French, without the address's secrets)."""


@dataclass(frozen=True)
class McpTool:
    name: str
    description: str
    input_schema: dict[str, Any]

    def as_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "input_schema": self.input_schema,
        }


@dataclass
class Detection:
    transport: str
    url: str
    tools: list[McpTool]
    tried: list[str] = field(default_factory=list)


def _first_error(exc: BaseException) -> BaseException:
    while isinstance(exc, BaseExceptionGroup) and exc.exceptions:
        exc = exc.exceptions[0]
    return exc


def describe(exc: BaseException) -> str:
    """A short reason, in French, never the server's full answer."""
    exc = _first_error(exc)
    if isinstance(exc, TimeoutError):
        return t("mcp.reason.timeout")
    if isinstance(exc, httpx2.HTTPStatusError):
        return t("mcp.reason.http", code=exc.response.status_code)
    if isinstance(exc, httpx2.ConnectError | ConnectionError | OSError):
        return unreachable_message(exc, t("mcp.reason.connection"))
    if isinstance(exc, McpError):
        return str(exc)
    return t("mcp.reason.not_mcp")


def guarded_http_client(
    headers: dict[str, str] | None = None,
    timeout: httpx2.Timeout | None = None,
    auth: httpx2.Auth | None = None,
) -> httpx2.AsyncClient:
    """Like the SDK's own client (no redirects followed), but checking each destination
    first (llamatch/net_guard.py)."""
    return httpx2.AsyncClient(
        headers=headers,
        timeout=timeout or httpx2.Timeout(30.0, read=300.0),
        auth=auth,
        transport=GuardedTransport2(),
    )


@asynccontextmanager
async def open_session(
    transport: str, url: str, headers: dict[str, str], timeout: float
) -> AsyncIterator[ClientSession]:
    if transport == SSE:
        connection = sse_client(
            url,
            headers=headers,
            timeout=timeout,
            sse_read_timeout=timeout,
            httpx_client_factory=guarded_http_client,
        )
        async with (
            connection as streams,
            ClientSession(streams[0], streams[1], read_timeout_seconds=timeout) as session,
        ):
            await session.initialize()
            yield session
        return
    async with (
        httpx2.AsyncClient(headers=headers, timeout=timeout, transport=GuardedTransport2()) as http,
        streamable_http_client(url, http_client=http) as streams,
        ClientSession(streams[0], streams[1], read_timeout_seconds=timeout) as session,
    ):
        await session.initialize()
        yield session


def clean_tools(listed: Any) -> list[McpTool]:
    """The server's tools, checked: odd names, huge descriptions or schemas are left out."""
    tools: list[McpTool] = []
    for tool in list(listed)[:MAX_TOOLS]:
        name = getattr(tool, "name", "")
        schema = getattr(tool, "input_schema", None) or getattr(tool, "inputSchema", None) or {}
        if not isinstance(name, str) or not name or len(name) > 64:
            continue
        if not all(c.isalnum() or c in "_-." for c in name):
            continue
        if not isinstance(schema, dict) or len(json.dumps(schema)) > MAX_SCHEMA:
            continue
        try:
            Draft202012Validator.check_schema(schema)
        except SchemaError:
            schema = {"type": "object"}
        description = str(getattr(tool, "description", "") or "")[:MAX_DESCRIPTION]
        tools.append(McpTool(name, description, schema))
    return tools


async def list_tools(
    transport: str, url: str, headers: dict[str, str], timeout: float
) -> list[McpTool]:
    with anyio.fail_after(timeout):
        async with open_session(transport, url, headers, timeout) as session:
            result = await session.list_tools()
    return clean_tools(result.tools)


def candidates(url: str, choice: str) -> list[tuple[str, str]]:
    """The (transport, address) pairs to try, in order. "auto" tries Streamable HTTP first
    (SSE first when the address ends with /sse); a bare host also tries /mcp and /sse."""
    parts = urlsplit(url)
    path = parts.path.rstrip("/")
    base_only = path == ""

    def at(new_path: str) -> str:
        return urlunsplit((parts.scheme, parts.netloc, new_path, parts.query, ""))

    tries: list[tuple[str, str]] = []
    if choice == STREAMABLE_HTTP:
        tries = [(STREAMABLE_HTTP, url)] + ([(STREAMABLE_HTTP, at("/mcp"))] if base_only else [])
    elif choice == SSE:
        tries = [(SSE, url)] + ([(SSE, at("/sse"))] if base_only else [])
    else:
        first = (
            [(SSE, url), (STREAMABLE_HTTP, url)]
            if path.endswith("/sse")
            else [
                (STREAMABLE_HTTP, url),
                (SSE, url),
            ]
        )
        tries = first + ([(STREAMABLE_HTTP, at("/mcp")), (SSE, at("/sse"))] if base_only else [])
    return tries


def where(url: str) -> str:
    """An address as shown in messages: path only (no host, no query that may hold a key)."""
    return urlsplit(url).path or "/"


async def detect(
    url: str, headers: dict[str, str], choice: str = "auto", timeout: float = 3.0
) -> Detection:
    """Finds the transport and address that answer (or forces `choice`). Raises McpError with
    the list of what was tried."""
    tried: list[str] = []
    for transport, address in candidates(url, choice):
        try:
            tools = await list_tools(transport, address, headers, timeout)
        except Exception as exc:  # each failure is listed, the next try goes on
            tried.append(
                t("mcp.try", transport=LABELS[transport], path=where(address), reason=describe(exc))
            )
            continue
        return Detection(transport, address, tools, tried)
    raise McpError(t("mcp.not_found_tries", tries=" ; ".join(tried)))


def result_text(result: Any, max_chars: int) -> tuple[bool, str]:
    """(is_error, text) of a tool result. Only text is kept; other contents are named."""
    pieces: list[str] = []
    for content in getattr(result, "content", None) or []:
        kind = getattr(content, "type", "")
        if kind == "text":
            pieces.append(str(getattr(content, "text", "")))
        else:
            pieces.append(t("mcp.content_ignored", kind=kind))
    structured = getattr(result, "structured_content", None)
    if not pieces and structured is not None:
        pieces.append(json.dumps(structured, ensure_ascii=False))
    text = "\n".join(pieces)
    if len(text) > max_chars:
        raise McpError(t("mcp.too_big", size=len(text), max=max_chars))
    return bool(getattr(result, "is_error", False)), text


async def call_tool(
    transport: str,
    url: str,
    headers: dict[str, str],
    name: str,
    arguments: dict[str, Any],
    *,
    timeout: float,
    max_chars: int,
) -> tuple[bool, str]:
    with anyio.fail_after(timeout):
        async with open_session(transport, url, headers, timeout) as session:
            result = await session.call_tool(name, arguments, read_timeout_seconds=timeout)
    return result_text(result, max_chars)
