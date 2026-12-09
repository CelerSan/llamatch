"""Artifacts written by the model in an answer (step 34): read while the answer streams
(llamatch/artifact_parser.py), saved as soon as each one ends, and replaced in the answer by a
reference `[[artifact:art_x:v2]]`.

Ids: the model's `id` is used only when it names an artifact of *this* conversation (a new
version). Any other id — none, unknown, another conversation's — gives a new artifact with an
id drawn by Llamatch; the model's id is remembered for the rest of the answer, so it can write
a second version of what it just created. An id is never taken from another user.

History: the references of past answers are sent back to the model as self-closing tags
(`<artifact id="art_x" type="html" title="…" version="2" />`, see for_model()), never as
`[[artifact:…]]`, which a model would copy. A model may still copy the tag instead of writing
a change: unchanged_targets() catches it (manual test of step 38; a plain-text note was tried
and copied just as much, and then showed as raw text).
"""

import asyncio
import html
import logging
import re
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import Engine
from sqlmodel import Session

from llamatch import cards, visuals
from llamatch.artifact_checks import BROWSER_CHECKED, ChecksBroker, Problem, check
from llamatch.artifact_edits import apply_edits
from llamatch.artifact_parser import ArtifactParser, Event, Opening
from llamatch.artifacts import (
    MAX_CONTENT_CHARS,
    add_version,
    artifacts_of,
    create_artifact,
    get_version,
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
    ignored: bool = False  # written during a correction, but not asked for: dropped
    chunks: list[str] = field(default_factory=list)
    size: int = 0
    too_long: bool = False


# Events carry "artifact_type", not "type" (the browser keeps "type" for the event's name).
# What the recorder asks the caller to do: add text to the answer, or send an event.
Output = tuple[str, str] | tuple[str, str, dict[str, Any]]


@dataclass
class _Edit:
    """A targeted change being written (step 38): applied when its tag closes."""

    model_id: str | None
    chunks: list[str] = field(default_factory=list)
    size: int = 0


@dataclass
class _Visual:
    """The visual being written (step 36a): it goes into the answer's text as it comes."""

    size: int = 0
    too_long: bool = False


@dataclass
class _Card:
    """The card being written (step 39a)."""

    kind: str
    chunks: list[str] = field(default_factory=list)
    size: int = 0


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
        targets: list[str] | None = None,
        change_asked: bool = False,
        cards: bool = False,
    ) -> None:
        """`checks` (step 36b): the browser checks what the server cannot (Mermaid); None when
        the browser does not, or when automatic correction is off."""
        self.engine = engine
        self.conversation_id = conversation_id
        self.message_id = message_id
        tags = (
            (("artifact", "artifact_edit") if artifacts else ())
            + (("visual",) if visuals else ())
            + (("card",) if cards else ())
        )
        self.parser = ArtifactParser(tags)
        self.writing: _Writing | None = None
        self.visual: _Visual | None = None
        # Step 39a: the card being written (kept until it ends: it is checked as a whole), how
        # many were written, and the kinds written right (during a correction: corrected).
        self.card: _Card | None = None
        self.card_count = 0
        self.cards_written: set[str] = set()
        self.edit: _Edit | None = None
        self.checks = checks
        # Step 36b: versions that cannot be shown, and those the browser is checking.
        self.problems: list[Problem] = []
        self.pending: list[tuple[Problem, asyncio.Future[str | None]]] = []
        self.aliases: dict[str, str] = {}  # id written by the model → real id (this answer)
        # Manual test of step 38: the artifacts the user asks to change (named with @, or open
        # in the panel with a request to change), those this answer only recalled
        # (self-closing tag) and those it wrote a version of.
        self.targets = list(targets or [])
        self.change_asked = change_asked
        self.recalled: dict[str, str] = {}
        self.written: set[str] = set()
        # During an automatic correction: the only artifacts that may be written (the others
        # are right; a local model tends to write them all again, and worse).
        self.only: set[str] | None = None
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
            elif kind == "start" and value.tag == "artifact_edit":  # type: ignore[union-attr]
                self.edit = _Edit(value.get("id"))  # type: ignore[union-attr]
            elif kind == "delta" and self.edit is not None:
                if self.edit.size < 2 * MAX_CONTENT_CHARS:
                    self.edit.chunks.append(value)  # type: ignore[arg-type]
                    self.edit.size += len(value)  # type: ignore[arg-type]
            elif kind == "end" and self.edit is not None:
                out.extend(self._apply_edit(bool(value)))
            elif kind == "mention" and value.tag == "artifact_edit":  # type: ignore[union-attr]
                pass  # an empty change: nothing to do
            elif kind == "start" and value.tag == "card":  # type: ignore[union-attr]
                self.card = _Card((value.get("kind") or "").lower())  # type: ignore[union-attr]
            elif kind == "delta" and self.card is not None:
                if self.card.size <= cards.MAX_CARD_CHARS:
                    self.card.chunks.append(value)  # type: ignore[arg-type]
                    self.card.size += len(value)  # type: ignore[arg-type]
            elif kind == "end" and self.card is not None:
                out.extend(self._end_card())
            elif kind == "mention" and value.tag == "card":  # type: ignore[union-attr]
                pass  # a past card copied by the model: nothing to show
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

    def _end_card(self) -> list[Output]:
        """A card written in full: shown if right, else a problem to correct (step 39a)."""
        c = self.card
        assert c is not None
        self.card = None
        self.card_count += 1
        text = "".join(c.chunks)
        data, error = cards.parse(text)
        raw = data
        if error is None:
            if c.size > cards.MAX_CARD_CHARS:
                error = t("cards.errors.too_long", max=cards.MAX_CARD_CHARS)
            else:
                data, error = cards.check(c.kind, data)
        if error is not None or data is None:
            self.problems.append(
                Problem(
                    f"card:{self.card_count}",
                    c.kind or "card",
                    cards.title_of(raw, c.kind),
                    0,
                    text.strip()[: cards.MAX_CARD_CHARS],
                    error or "",
                )
            )
            return []
        self.cards_written.add(c.kind)
        return [("text", cards.block(c.kind, data))]

    def _resolve(self, model_id: str | None) -> str | None:
        """The real id of an artifact the model names, if it is one of this conversation."""
        if not model_id:
            return None
        real = self.aliases.get(model_id, model_id)
        return real if real in self.known else None

    def _start(self, opening: Opening) -> list[Output]:
        model_id = opening.get("id")
        existing = self._resolve(model_id)
        if self.only is not None and existing not in self.only:
            self.writing = _Writing(id="", type=None, title="", update=False, ignored=True)
            return []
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
        if w is None or w.ignored:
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
        if w.ignored:
            return []
        incomplete = incomplete or w.too_long
        content = clean_content("".join(w.chunks))
        return self._finish(w, content, incomplete)

    def _apply_edit(self, incomplete: bool) -> list[Output]:
        """Step 38: the replacements applied to the latest version make the next one. Refused
        (no new version): the error is kept as a problem, sent back to the model if automatic
        correction is on, and the answer points to the unchanged version."""
        e = self.edit
        self.edit = None
        if e is None or incomplete:  # cut before its end: nothing is applied
            return []
        existing = self._resolve(e.model_id)
        if self.only is not None and existing not in self.only:
            return []
        if existing is None:
            note = t("artifacts.edit.unknown", id=(e.model_id or "?")[:40])
            return [("text", f"\n\n_{note}_\n\n")]
        known = self.known[existing]
        with Session(self.engine) as db:
            current = get_version(db, existing)
        if current is None:
            return []
        written = "".join(e.chunks)
        content, error = apply_edits(current.content, written, current.number)
        if content is None:
            self.problems.append(
                Problem(
                    existing,
                    known.type,
                    known.title,
                    current.number,
                    written.strip("\n"),
                    error or "",
                    latest=current.content,
                )
            )
            return [("text", reference(existing, current.number))]
        if len(content) > MAX_CONTENT_CHARS:
            content = content[:MAX_CONTENT_CHARS]
        w = _Writing(id=existing, type=known.type, title=known.title, update=True)
        return self._finish(w, content, False)

    def _finish(self, w: _Writing, content: str, incomplete: bool) -> list[Output]:
        kind = w.type or normalize_type(None, content)
        number = self._save(w, kind, content, incomplete)
        if number is None:  # the conversation was deleted meanwhile
            return []
        self.known[w.id] = Known(kind, w.title, number)
        self.written.add(w.id)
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

    def unchanged_targets(self) -> list[Problem]:
        """Artifacts the user asked to change of which the answer wrote no new version (it
        only recalled them, or the message asks for a change): nothing changed for the user,
        so it is a problem to correct."""
        found = []
        already = {p.id for p in self.problems}  # e.g. a refused <artifact_edit>: said once
        for artifact_id in self.targets:
            recalled = artifact_id in self.recalled
            if artifact_id in self.written or artifact_id in already:
                continue
            if not (recalled or self.change_asked):
                continue
            with Session(self.engine) as db:
                current = get_version(db, artifact_id)
            if current is None:
                continue
            known = self.known[artifact_id]
            found.append(
                Problem(
                    artifact_id,
                    known.type,
                    known.title,
                    current.number,
                    self.recalled.get(artifact_id, ""),
                    t("artifacts.edit.recalled_only" if recalled else "artifacts.edit.not_written"),
                    latest=current.content,
                )
            )
        return found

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
        if existing is None or (self.only is not None and existing not in self.only):
            return []
        self.recalled.setdefault(
            existing,
            "<artifact "
            + " ".join(f'{name}="{value}"' for name, value in opening.attributes.items())
            + " />",
        )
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


def full_tag(artifact_id: str, known: Known, content: str) -> str:
    return (
        f'<artifact id="{artifact_id}" type="{known.type}" title="{_attribute(known.title)}">\n'
        f"{content}\n</artifact>"
    )


def for_model(
    text: str, known: dict[str, Known], written: dict[str, tuple[int, str]] | None = None
) -> str:
    """An answer as sent back to the model: each reference becomes a self-closing tag.

    Manual test of step 38 (Qwen, 15 changes in 5 conversations): a model copies the shape of
    its past answers, so a past answer made of a self-closing tag taught it to answer "change
    it" with that tag. So:
    - `written` (artifact id → (version, content)): versions this answer wrote that are the
      latest of an artifact the user talks about; they go back in full, as written;
    - only the last reference to an artifact in an answer is kept (the one before an automatic
      correction was the mistake)."""
    written = written or {}
    last = {m.group(1): m.start() for m in REFERENCE.finditer(text)}

    def one(m: re.Match[str]) -> str:
        artifact_id, number = m.group(1), int(m.group(2))
        if last[artifact_id] != m.start():
            return ""
        k = known.get(artifact_id)
        if k is not None and written.get(artifact_id, (0, ""))[0] == number:
            return full_tag(artifact_id, k, written[artifact_id][1])
        return self_closing(artifact_id, k, number)

    return REFERENCE.sub(one, text)


def artifacts_list(known: dict[str, Known]) -> str:
    """The conversation's artifacts, one per line, for the system prompt."""
    return "\n".join(
        f'- <artifact id="{artifact_id}" type="{k.type}" title="{_attribute(k.title)}"'
        f' version="{k.latest}" />'
        for artifact_id, k in known.items()
    )
