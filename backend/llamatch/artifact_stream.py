"""Artifacts written by the model in an answer (step 34): read while the answer streams
(llamatch/artifact_parser.py), saved as soon as each one ends, and replaced in the answer by a
reference `[[artifact:art_x:v2]]`.

Ids: the model's `id` is used only when it names an artifact of *this* conversation (a new
version). Any other id — none, unknown, another conversation's — gives a new artifact with an
id drawn by Llamatch; the model's id is remembered for the rest of the answer, so it can write
a second version of what it just created. An id is never taken from another user.

History: the references of past answers are sent back to the model as self-closing tags
(`<artifact id="art_x" type="html" title="…" version="2" />`, see for_model()), never as
`[[artifact:…]]`, which a model would copy.
"""

import asyncio
import html
import logging
import re
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import Engine
from sqlmodel import Session

from llamatch import visuals
from llamatch.artifact_checks import BROWSER_CHECKED, ChecksBroker, Problem, check
from llamatch.artifact_parser import ArtifactParser, Event, Opening
from llamatch.artifacts import (
    MAX_CONTENT_CHARS,
    add_version,
    artifacts_of,
    create_artifact,
    latest_number,
    new_artifact_id,
)
from llamatch.i18n import t
from llamatch.models import Artifact, ArtifactAuthor, ArtifactType, Conversation

logger = logging.getLogger(__name__)

REFERENCE = re.compile(r"\[\[artifact:(art_[a-z0-9]{1,12}):v(\d{1,6})\]\]")
MAX_TITLE = 200

# Names models use for the types (MIME types, Anthropic's, common spellings).
_TYPE_ALIASES = {
    "text/html": "html",
    "htm": "html",
    "application/vnd.ant.html": "html",
    "image/svg+xml": "svg",
    "application/vnd.ant.svg": "svg",
    "application/vnd.ant.mermaid": "mermaid",
    "text/markdown": "markdown",
    "md": "markdown",
    "application/vnd.ant.react": "react",
    "jsx": "react",
    "tsx": "react",
    "chart.js": "chartjs",
    "chart": "chartjs",
    "vega-lite": "vegalite",
    "vega": "vegalite",
    "application/vnd.ant.code": "code",
    "csv": "table",
}
_TYPES = {member.value for member in ArtifactType}
_MERMAID_START = re.compile(
    r"(graph|flowchart|sequencediagram|classdiagram|statediagram|erdiagram|gantt|pie|mindmap)\b"
)
_FENCE = re.compile(r"\A[ \t]*(```|~~~)[^\n]*\n(?P<body>.*?)\n?[ \t]*\1[ \t]*\Z", re.DOTALL)


def reference(artifact_id: str, number: int) -> str:
    return f"[[artifact:{artifact_id}:v{number}]]"


def known_type(value: str | None) -> str | None:
    """The model's type, or a known alias of it; None if it names no type of ArtifactType."""
    name = (value or "").strip().lower()
    name = _TYPE_ALIASES.get(name, name)
    return name if name in _TYPES else None


def normalize_type(value: str | None, content: str = "") -> str:
    """A type of ArtifactType: the model's, a known alias of it, else guessed from the
    content."""
    typed = known_type(value)
    if typed is not None:
        return typed
    start = content.lstrip()[:200].lower()
    if start.startswith("<svg"):
        return ArtifactType.SVG
    if start.startswith(("<!doctype html", "<html")):
        return ArtifactType.HTML
    if _MERMAID_START.match(start):
        return ArtifactType.MERMAID
    if start.startswith("#"):
        return ArtifactType.MARKDOWN
    return ArtifactType.CODE


def clean_content(content: str) -> str:
    """Blank lines around the content removed, and the code block around it if the model
    wrapped it in one (```html … ```)."""
    text = content.strip("\n")
    fenced = _FENCE.match(text)
    if fenced:
        text = fenced.group("body").strip("\n")
    return text


def clean_title(value: str | None) -> str:
    title = " ".join((value or "").split())[:MAX_TITLE]
    return title or t("artifacts.untitled")


@dataclass
class Known:
    """An artifact of the conversation, as the model may refer to it."""

    type: str
    title: str
    latest: int


@dataclass
class _Writing:
    """The artifact being written."""

    id: str
    type: str | None  # None: to be guessed from the content
    title: str
    update: bool  # a new version of a known artifact
    chunks: list[str] = field(default_factory=list)
    size: int = 0
    too_long: bool = False


# Events carry "artifact_type", not "type" (the browser keeps "type" for the event's name).
# What the recorder asks the caller to do: add text to the answer, or send an event.
Output = tuple[str, str] | tuple[str, str, dict[str, Any]]


@dataclass
class _Visual:
    """The visual being written (step 36a): it goes into the answer's text as it comes."""

    size: int = 0
    too_long: bool = False


class ArtifactRecorder:
    """Reads the answer's text, saves the artifacts in it, and returns what to show. With
    `visuals` (step 36a), it also reads `<visual>` and writes it in Llamatch's own form (see
    llamatch/visuals.py)."""

    def __init__(
        self,
        engine: Engine,
        conversation_id: int,
        message_id: int,
        artifacts: bool = True,
        visuals: bool = False,
        checks: ChecksBroker | None = None,
    ) -> None:
        """`checks` (step 36b): the browser checks what the server cannot (Mermaid); None when
        the browser does not, or when automatic correction is off."""
        self.engine = engine
        self.conversation_id = conversation_id
        self.message_id = message_id
        tags = (("artifact",) if artifacts else ()) + (("visual",) if visuals else ())
        self.parser = ArtifactParser(tags)
        self.writing: _Writing | None = None
        self.visual: _Visual | None = None
        self.checks = checks
        # Step 36b: versions that cannot be shown, and those the browser is checking.
        self.problems: list[Problem] = []
        self.pending: list[tuple[Problem, asyncio.Future[str | None]]] = []
        self.aliases: dict[str, str] = {}  # id written by the model → real id (this answer)
        with Session(engine) as db:
            self.known = known_artifacts(db, conversation_id)

    def feed(self, text: str) -> list[Output]:
        return self._handle(self.parser.feed(text))

    def flush(self) -> list[Output]:
        """End of the model's text (or of a tool round): an artifact still open ends
        incomplete."""
        return self._handle(self.parser.flush())

    def _handle(self, events: list[Event]) -> list[Output]:
        out: list[Output] = []
        for kind, value in events:
            if kind == "text":
                out.append(("text", value))  # type: ignore[arg-type]
            elif kind == "start" and value.tag == "visual":  # type: ignore[union-attr]
                self.visual = _Visual()
                out.append(("text", visuals.start(visuals.clean_title(value.get("title")))))  # type: ignore[union-attr]
            elif kind == "start":
                out.extend(self._start(value))  # type: ignore[arg-type]
            elif kind == "delta" and self.visual is not None:
                out.extend(self._visual_delta(value))  # type: ignore[arg-type]
            elif kind == "delta":
                out.extend(self._delta(value))  # type: ignore[arg-type]
            elif kind == "end" and self.visual is not None:
                out.append(("text", visuals.end(bool(value) or self.visual.too_long)))
                self.visual = None
            elif kind == "end":
                out.extend(self._end(bool(value)))
            elif kind == "mention" and value.tag == "visual":  # type: ignore[union-attr]
                pass  # a past visual copied by the model: nothing to show
            elif kind == "mention":
                out.extend(self._mention(value))  # type: ignore[arg-type]
        return out

    def _resolve(self, model_id: str | None) -> str | None:
        """The real id of an artifact the model names, if it is one of this conversation."""
        if not model_id:
            return None
        real = self.aliases.get(model_id, model_id)
        return real if real in self.known else None

    def _start(self, opening: Opening) -> list[Output]:
        model_id = opening.get("id")
        existing = self._resolve(model_id)
        if existing is not None:
            known = self.known[existing]
            title = opening.get("title")
            self.writing = _Writing(
                id=existing,
                type=known.type,
                title=clean_title(title) if title else known.title,
                update=True,
            )
        else:
            with Session(self.engine) as db:
                new_id = new_artifact_id(db)
            if model_id:
                self.aliases[model_id] = new_id
            self.writing = _Writing(
                id=new_id,
                type=known_type(opening.get("type")),
                title=clean_title(opening.get("title")),
                update=False,
            )
        w = self.writing
        return [
            (
                "event",
                "artifact_start",
                {"id": w.id, "artifact_type": w.type, "title": w.title, "update": w.update},
            )
        ]

    def _visual_delta(self, text: str) -> list[Output]:
        v = self.visual
        assert v is not None
        room = visuals.MAX_VISUAL_CHARS - v.size
        if len(text) > room:
            text, v.too_long = text[: max(room, 0)], True
        if not text:
            return []
        v.size += len(text)
        return [("text", visuals.safe_content(text))]

    def _delta(self, text: str) -> list[Output]:
        w = self.writing
        if w is None:
            return []
        room = MAX_CONTENT_CHARS - w.size
        if len(text) > room:
            text, w.too_long = text[: max(room, 0)], True
        if not text:
            return []
        w.chunks.append(text)
        w.size += len(text)
        return [("event", "artifact_delta", {"id": w.id, "text": text})]

    def _end(self, incomplete: bool) -> list[Output]:
        w = self.writing
        if w is None:
            return []
        self.writing = None
        incomplete = incomplete or w.too_long
        content = clean_content("".join(w.chunks))
        kind = w.type or normalize_type(None, content)
        number = self._save(w, kind, content, incomplete)
        if number is None:  # the conversation was deleted meanwhile
            return []
        self.known[w.id] = Known(kind, w.title, number)
        end: dict[str, Any] = {
            "id": w.id,
            "artifact_type": kind,
            "title": w.title,
            "version": number,
            "incomplete": incomplete,
        }
        if not incomplete:  # an incomplete one is known to be cut: nothing to correct
            error = check(kind, content)
            if error:
                self.problems.append(Problem(w.id, kind, w.title, number, content, error))
            elif kind in BROWSER_CHECKED and self.checks is not None:
                future = self.checks.open(self.message_id, w.id, number)
                self.pending.append((Problem(w.id, kind, w.title, number, content, ""), future))
                end["check"] = kind  # the browser checks it and sends the result
        return [("event", "artifact_end", end), ("text", reference(w.id, number))]

    def settle_checks(self) -> None:
        """The browser's results that arrived become problems; the others are given up."""
        for problem, future in self.pending:
            if future.done() and future.result():
                problem.error = future.result() or ""
                self.problems.append(problem)
            if self.checks is not None:
                self.checks.close(self.message_id, problem.id, problem.version)
        self.pending = []

    def take_problems(self) -> list[Problem]:
        found, self.problems = self.problems, []
        return found

    def _save(self, w: _Writing, kind: str, content: str, incomplete: bool) -> int | None:
        with Session(self.engine) as db:
            conversation = db.get(Conversation, self.conversation_id)
            if conversation is None:
                return None
            if w.update:
                artifact = db.get(Artifact, w.id)
                if artifact is None:  # deleted meanwhile: written again as a new one
                    w.update = False
                else:
                    title = w.title if w.title != artifact.title else None
                    version = add_version(
                        db,
                        artifact,
                        content,
                        ArtifactAuthor.LLM,
                        message_id=self.message_id,
                        title=title,
                        incomplete=incomplete,
                    )
                    return version.number
            _, version = create_artifact(
                db,
                conversation,
                kind,
                w.title,
                content,
                ArtifactAuthor.LLM,
                message_id=self.message_id,
                artifact_id=w.id,
                incomplete=incomplete,
            )
            return version.number

    def _mention(self, opening: Opening) -> list[Output]:
        """`<artifact id="…" />`: a reference to an existing artifact; dropped if unknown."""
        existing = self._resolve(opening.get("id"))
        if existing is None:
            return []
        latest = self.known[existing].latest
        asked = opening.get("version") or ""
        number = int(asked) if asked.isdigit() and 1 <= int(asked) <= latest else latest
        return [("text", reference(existing, number))]


def known_artifacts(db: Session, conversation_id: int) -> dict[str, Known]:
    found = artifacts_of(db, conversation_id)
    return {a.id: Known(a.type, a.title, latest_number(db, a.id)) for a in found}


def _attribute(value: str) -> str:
    return html.escape(value, quote=True)


def self_closing(artifact_id: str, known: Known | None, number: int) -> str:
    if known is None:
        return f'<artifact id="{artifact_id}" version="{number}" />'
    return (
        f'<artifact id="{artifact_id}" type="{known.type}" title="{_attribute(known.title)}"'
        f' version="{number}" />'
    )


def for_model(text: str, known: dict[str, Known]) -> str:
    """An answer as sent back to the model: each reference becomes a self-closing tag."""
    return REFERENCE.sub(
        lambda m: self_closing(m.group(1), known.get(m.group(1)), int(m.group(2))), text
    )


def artifacts_list(known: dict[str, Known]) -> str:
    """The conversation's artifacts, one per line, for the system prompt."""
    return "\n".join(
        f'- <artifact id="{artifact_id}" type="{k.type}" title="{_attribute(k.title)}"'
        f' version="{k.latest}" />'
        for artifact_id, k in known.items()
    )
