"""Checks of the artifacts a model writes (step 36b), run when an artifact's tag closes.

What the server can check by itself: an SVG is well-formed XML with an <svg> root and of a
reasonable size; JSON parses for chartjs, vegalite and JSON tables, with the shape Llamatch
draws; a CSV table has the same number of columns on every line; a page loads nothing from
outside (it would be blocked by the frame's policy); a mini-application (step 37, an html
artifact written as JSON files) has its files and an index.html. Mermaid diagrams and React
components are checked by the browser, with Mermaid's parser and the React compiler (see
ChecksBroker).

The messages are in the user's language: they are shown with the artifact *and* sent to the
model so it can correct it (they come from Llamatch, never from a web page).
"""

import asyncio
import csv
import io
import json
import re
from dataclasses import dataclass, field
from xml.etree import ElementTree

from llamatch.i18n import t

MAX_SVG_CHARS = 300_000
MAX_ERROR_CHARS = 500
_EXTERNAL = re.compile(
    r"""<(?:script|link|img|iframe|audio|video|source|embed|object)\b[^>]*?\b(?:src|href|data)\s*=\s*["']?\s*((?:https?:)?//[^\s"'>]+)"""
    r"""|@import\s+(?:url\(\s*)?["']?\s*((?:https?:)?//[^\s"')]+)""",
    re.IGNORECASE,
)


def _json(content: str) -> tuple[object, str | None]:
    try:
        return json.loads(content), None
    except json.JSONDecodeError as exc:
        return None, t("artifacts.check.json", line=exc.lineno, column=exc.colno, detail=exc.msg)


def _svg(content: str) -> str | None:
    if len(content) > MAX_SVG_CHARS:
        return t("artifacts.check.svg_too_large", max=MAX_SVG_CHARS)
    try:
        root = ElementTree.fromstring(content)  # expat refuses entity expansion attacks
    except ElementTree.ParseError as exc:
        line, column = exc.position
        return t("artifacts.check.svg", line=line, column=column + 1, detail=str(exc).split(":")[0])
    if not root.tag.endswith("svg"):
        return t("artifacts.check.svg_root")
    return None


def _chart(content: str) -> str | None:
    value, error = _json(content)
    if error:
        return error
    if not isinstance(value, dict) or "type" not in value or "data" not in value:
        return t("artifacts.check.chart_shape")
    return None


def _vegalite(content: str) -> str | None:
    value, error = _json(content)
    if error:
        return error
    if not isinstance(value, dict):
        return t("artifacts.check.vegalite_shape")
    return None


def _table(content: str) -> str | None:
    text = content.strip()
    if not text:
        return t("artifacts.check.table_empty")
    if text[0] in "[{":
        value, error = _json(text)
        if error:
            return error
        rows = value.get("rows") if isinstance(value, dict) else value
        if not isinstance(rows, list) or not rows:
            return t("artifacts.check.table_shape")
        return None
    if text.startswith("|"):  # a Markdown table: read as it comes
        return None
    lines = [line for line in text.splitlines() if line.strip()]
    delimiter = ";" if lines[0].count(";") > lines[0].count(",") else ","
    expected = None
    for number, row in enumerate(csv.reader(io.StringIO("\n".join(lines)), delimiter=delimiter), 1):
        if expected is None:
            expected = len(row)
        elif len(row) != expected:
            return t("artifacts.check.csv", line=number, found=len(row), expected=expected)
    return None


def _external(content: str) -> str | None:
    found = _EXTERNAL.search(content)
    if found:
        address = (found.group(1) or found.group(2))[:120]
        return t("artifacts.check.external", address=address)
    return None


def _app(content: str) -> str | None:
    """A mini-application (step 37): {"files": {"index.html": "…", "app.js": "…", …}}."""
    data, error = _json(content)
    if error:
        return error
    files = data.get("files") if isinstance(data, dict) else None
    if (
        not isinstance(files, dict)
        or not files
        or not all(isinstance(text, str) for text in files.values())
    ):
        return t("artifacts.check.app_shape")
    names = [name.strip().removeprefix("./").removeprefix("/") for name in files]
    pages = [name for name in names if name.lower().endswith(".html")]
    if "index.html" not in names and len(pages) != 1:
        return t("artifacts.check.app_index")
    for text in files.values():
        if message := _external(text):
            return message
    return None


def _html(content: str) -> str | None:
    return _app(content) if content.lstrip().startswith("{") else _external(content)


_CHECKS = {"svg": _svg, "chartjs": _chart, "vegalite": _vegalite, "table": _table, "html": _html}

# Types the browser checks (its parser is not available to the server).
BROWSER_CHECKED = frozenset({"mermaid", "react"})


def check(artifact_type: str, content: str) -> str | None:
    """What is wrong with the artifact, in a sentence; None when it can be shown."""
    run = _CHECKS.get(artifact_type)
    message = run(content) if run else None
    return message[:MAX_ERROR_CHARS] if message else None


@dataclass
class Problem:
    """An artifact version that cannot be shown as written."""

    id: str
    type: str
    title: str
    version: int
    content: str
    error: str
    # Step 38: a targeted change that could not be applied (content = the change written);
    # `latest` = the version it was meant for, given back to the model to copy from.
    latest: str | None = None

    def as_dict(self) -> dict[str, object]:
        return {"id": self.id, "version": self.version, "error": self.error}


@dataclass
class ChecksBroker:
    """Checks done by the browser (Mermaid), awaited by the answer being written: the answer
    opens one per artifact version, the browser sends the result (POST
    /api/messages/{id}/artifact-checks)."""

    waiting: dict[tuple[int, str, int], asyncio.Future[str | None]] = field(default_factory=dict)

    def open(self, message_id: int, artifact_id: str, version: int) -> asyncio.Future[str | None]:
        future: asyncio.Future[str | None] = asyncio.get_running_loop().create_future()
        self.waiting[(message_id, artifact_id, version)] = future
        return future

    def resolve(self, message_id: int, artifact_id: str, version: int, error: str | None) -> bool:
        future = self.waiting.pop((message_id, artifact_id, version), None)
        if future is None or future.done():
            return False
        future.set_result(error[:MAX_ERROR_CHARS] if error else None)
        return True

    def close(self, message_id: int, artifact_id: str, version: int) -> None:
        self.waiting.pop((message_id, artifact_id, version), None)


FIX_MARKER = "Llamatch checked what you just wrote"


def is_card(problem: Problem) -> bool:
    """A card (step 39a) that cannot be shown: its id is "card:<n>", its type the kind."""
    return problem.id.startswith("card:")


def fix_request(problems: list[Problem]) -> str:
    """The one message asking the model to correct its artifacts (automatic correction), and
    its cards (step 39a)."""
    cards = [p for p in problems if is_card(p)]
    problems = [p for p in problems if not is_card(p)]
    parts = [f"{FIX_MARKER}: these artifacts cannot be shown."]
    if not problems:
        parts = [f"{FIX_MARKER}: these cards cannot be shown."]
    for p in cards:
        parts.append(f'- card {p.type} ("{p.title}"): {p.error}\nWhat you wrote:\n{p.content}')
    if cards:
        kinds = ", ".join(dict.fromkeys(p.type for p in cards))
        parts.append(
            f"Write each of these cards ({kinds}) again in full, corrected, between "
            '<card kind="…"> and </card>: only the JSON object inside.'
            + ("" if problems else " Before them, one short sentence at most; no other text.")
        )
    if not problems:
        return "\n\n".join(parts)
    for p in problems:
        title = p.title.replace("&", "&amp;").replace('"', "&quot;")
        part = (
            f'- {p.id} ({p.type}, "{p.title}"): {p.error}\n'
            f'Opening tag to use: <artifact id="{p.id}" type="{p.type}" title="{title}">\n'
            f"What you wrote:\n{p.content or '(no artifact)'}"
        )
        if p.latest is not None:
            part += f"\nIts latest version (v{p.version}), unchanged:\n{p.latest}"
        parts.append(part)
    edits = any(p.latest is not None for p in problems)
    parts.append(
        "Write each of them again in full, corrected, with the same id, between <artifact> and "
        "</artifact>"
        + (
            " (for a change that could not be applied, you may instead send a corrected "
            "<artifact_edit> whose <old> texts are copied exactly from the latest version)"
            if edits
            else ""
        )
        + ". Write only the artifacts listed here: the others are right, do not write them "
        "again. Before them, one short sentence at most; no other text."
    )
    return "\n\n".join(parts)
