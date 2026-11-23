"""Tools the model may call (step 32a): a registry, argument validation, execution with limits.

Every result is untrusted data, never an instruction: it is sent back to the model framed as
data (see framed()), and Llamatch never runs or renders it."""

import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import jsonschema

from llamatch.i18n import t

ToolFunction = Callable[[dict[str, Any]], Awaitable[str]]


class ToolError(Exception):
    """The tool could not do what was asked (message sent back to the model, in French)."""


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    parameters: dict[str, Any]  # JSON schema of the arguments
    run: ToolFunction
    category: str = "base"

    def openai(self) -> dict[str, Any]:
        """The tool as the OpenAI `tools` list describes it."""
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


@dataclass
class ToolRegistry:
    tools: dict[str, Tool] = field(default_factory=dict)

    def add(self, tool: Tool) -> None:
        self.tools[tool.name] = tool

    def openai(self) -> list[dict[str, Any]]:
        return [tool.openai() for tool in self.tools.values()]


@dataclass(frozen=True)
class Outcome:
    status: str  # "success" | "error" | "refused" (not run: the user said no, step 32b)
    result: str  # what the model receives (already shortened)
    duration_ms: int


def shorten(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    return f"{text[:limit]}\n" + t("tools.result_cut", kept=limit, total=len(text))


@dataclass(frozen=True)
class Prepared:
    """A call whose tool exists and whose arguments are valid: ready to run."""

    tool: Tool
    arguments: dict[str, Any]


def prepare(registry: ToolRegistry, name: str, raw_arguments: str) -> Prepared | str:
    """Checks a call asked by the model; returns the error (in French) when it cannot run."""
    tool = registry.tools.get(name)
    if tool is None:
        return t("tools.unknown", name=name)
    try:
        arguments = json.loads(raw_arguments or "{}")
    except ValueError:
        return t("tools.arguments_not_json")
    if not isinstance(arguments, dict):
        return t("tools.arguments_not_object")
    try:
        jsonschema.validate(arguments, tool.parameters)
    except jsonschema.ValidationError as exc:
        where = "/".join(str(p) for p in exc.absolute_path) or "arguments"
        return t("tools.arguments_invalid", where=where, reason=exc.message)
    except jsonschema.SchemaError:  # e.g. a schema sent by an MCP server
        return t("tools.schema_invalid")
    return Prepared(tool, arguments)


def refused(text: str, max_chars: int) -> Outcome:
    return Outcome("refused", shorten(text, max_chars), 0)


async def execute(prepared: Prepared, *, timeout: float, max_chars: int) -> Outcome:
    """Runs a prepared call. Never raises: a failure or the time limit becomes an error result
    the model can read."""
    started = time.monotonic()

    def done(status: str, text: str) -> Outcome:
        elapsed = int((time.monotonic() - started) * 1000)
        return Outcome(status, shorten(text, max_chars), elapsed)

    try:
        result = await asyncio.wait_for(prepared.tool.run(prepared.arguments), timeout)
    except TimeoutError:
        return done("error", t("tools.timeout", seconds=f"{timeout:g}"))
    except ToolError as exc:
        return done("error", t("tools.error", reason=exc))
    except Exception:  # a tool's bug never stops the answer, and its details stay private
        return done("error", t("tools.failed"))
    return done("success", result)


async def call(
    registry: ToolRegistry, name: str, raw_arguments: str, *, timeout: float, max_chars: int
) -> Outcome:
    """Checks and runs one call (no approval asked). Never raises: every problem becomes an
    error result the model can read (unknown tool, invalid arguments, failure, time limit)."""
    prepared = prepare(registry, name, raw_arguments)
    if isinstance(prepared, str):
        return Outcome("error", shorten(prepared, max_chars), 0)
    return await execute(prepared, timeout=timeout, max_chars=max_chars)


def tool_note() -> str:
    """Added to the system prompt when tools are offered (in the user's language)."""
    return t("tools.note")


def framed(name: str, outcome: Outcome) -> str:
    """The result as the model receives it: marked as data from a tool, not instructions."""
    status = outcome.status if outcome.status in ("success", "refused") else "error"
    state = t(f"tools.state.{status}")
    return f"{t('tools.framed', name=name, state=state)}\n{outcome.result}"
