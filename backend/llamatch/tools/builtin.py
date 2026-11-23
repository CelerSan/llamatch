"""Built-in tools (step 32a): get_current_time and get_runtime_info (they describe the user's
browser: its time zone and system, sent with each message) and calculator."""

import ast
import datetime as dt
import json
import math
import operator
from dataclasses import dataclass
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from llamatch.i18n import t
from llamatch.tools import Tool, ToolError, ToolRegistry

# Systems a browser may report (anything else is ignored).
SYSTEMS = ("Linux", "Windows", "macOS", "Android", "iOS", "ChromeOS")

RUNTIME_NOTE = (
    "This environment is browser-only, it cannot read or modify local files, and it cannot "
    "run shell commands. To get local file access, tell user to launch llama-server with the "
    "--agent argument."
)


@dataclass(frozen=True)
class ClientInfo:
    """What the user's browser tells about itself (already checked: valid IANA time zone,
    known system), or None."""

    timezone: str | None = None
    os: str | None = None


def valid_timezone(name: str | None) -> str | None:
    if not name or len(name) > 64:
        return None
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return None
    return name


def make_current_time(client: ClientInfo):
    async def current_time(arguments: dict[str, Any]) -> str:
        return describe_time(arguments.get("timezone") or client.timezone or "UTC")

    return current_time


def make_runtime_info(client: ClientInfo):
    async def runtime_info(_: dict[str, Any]) -> str:
        return json.dumps({"note": RUNTIME_NOTE, "os": client.os or "unknown"})

    return runtime_info


def describe_time(zone_name: str) -> str:
    try:
        zone = ZoneInfo(zone_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ToolError(t("tools.time.unknown_zone", zone=zone_name)) from exc
    now = dt.datetime.now(zone)
    spoken = t(
        "tools.time.spoken",
        weekday=t("tools.time.days").split("|")[now.weekday()],
        day=now.day,
        month=t("tools.time.months").split("|")[now.month - 1],
        year=now.year,
        time=f"{now:%H:%M}",
    )
    return f"{now.isoformat(timespec='seconds')} ({spoken}, {zone_name})"


# --- calculator: an expression is analysed, never run with eval -------------------------

OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}
FUNCTIONS = {
    "sqrt": math.sqrt,
    "abs": abs,
    "round": round,
    "floor": math.floor,
    "ceil": math.ceil,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "log": math.log,
    "log10": math.log10,
    "exp": math.exp,
}
CONSTANTS = {"pi": math.pi, "e": math.e}
MAX_EXPONENT = 1000
MAX_DIGITS = 1000  # results with more digits are refused (no endless computation)


def evaluate(expression: str) -> int | float:
    try:
        tree = ast.parse(
            expression.replace("×", "*").replace("÷", "/").replace("^", "**"), mode="eval"
        )
    except SyntaxError as exc:
        raise ToolError(t("tools.calc.invalid")) from exc
    return _value(tree.body)


def _value(node: ast.AST) -> int | float:
    if (
        isinstance(node, ast.Constant)
        and isinstance(node.value, int | float)
        and not isinstance(node.value, bool)
    ):
        return node.value
    if isinstance(node, ast.Name) and node.id in CONSTANTS:
        return CONSTANTS[node.id]
    if isinstance(node, ast.UnaryOp) and type(node.op) in UNARY:
        return UNARY[type(node.op)](_value(node.operand))
    if isinstance(node, ast.BinOp) and type(node.op) in OPERATORS:
        left, right = _value(node.left), _value(node.right)
        if isinstance(node.op, ast.Pow) and abs(right) > MAX_EXPONENT:
            raise ToolError(t("tools.calc.exponent", max=MAX_EXPONENT))
        try:
            result = OPERATORS[type(node.op)](left, right)
        except ZeroDivisionError as exc:
            raise ToolError(t("tools.calc.zero")) from exc
        except OverflowError as exc:
            raise ToolError(t("tools.calc.too_big")) from exc
        if isinstance(result, int) and result.bit_length() > MAX_DIGITS * 4:
            raise ToolError(t("tools.calc.too_big"))
        return result
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in FUNCTIONS
        and not node.keywords
        and len(node.args) <= 2
    ):
        try:
            return FUNCTIONS[node.func.id](*(_value(a) for a in node.args))
        except (ValueError, OverflowError, TypeError) as exc:
            raise ToolError(t("tools.calc.impossible", name=node.func.id)) from exc
    raise ToolError(t("tools.calc.allowed"))


async def calculator(arguments: dict[str, Any]) -> str:
    expression = arguments["expression"]
    result = evaluate(expression)
    if isinstance(result, float) and result.is_integer() and abs(result) < 1e15:
        result = int(result)
    return f"{expression} = {result}"


def builtin_tools(client: ClientInfo | None = None) -> ToolRegistry:
    client = client or ClientInfo()
    registry = ToolRegistry()
    registry.add(
        Tool(
            name="get_current_time",
            description=t("tools.builtin.current_time"),
            parameters={
                "type": "object",
                "properties": {
                    "timezone": {
                        "type": "string",
                        "description": t("tools.builtin.timezone"),
                        "maxLength": 64,
                    }
                },
                "additionalProperties": False,
            },
            run=make_current_time(client),
            category="browser",
        )
    )
    registry.add(
        Tool(
            name="get_runtime_info",
            description=t("tools.builtin.runtime_info"),
            parameters={"type": "object", "properties": {}, "additionalProperties": False},
            run=make_runtime_info(client),
            category="browser",
        )
    )
    registry.add(
        Tool(
            name="calculator",
            description=t("tools.builtin.calculator"),
            parameters={
                "type": "object",
                "properties": {
                    "expression": {
                        "type": "string",
                        "description": t("tools.builtin.expression"),
                        "minLength": 1,
                        "maxLength": 200,
                    }
                },
                "required": ["expression"],
                "additionalProperties": False,
            },
            run=calculator,
            category="demo",
        )
    )
    return registry
