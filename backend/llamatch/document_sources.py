"""The documents of the workspace in an answer (step 48): the passages given to the model are
numbered, the model cites them ("[1]"), and they are kept with the answer (metadata "sources").

Two ways, chosen in the workspace settings:
- "auto": the question is searched before it is sent, and the passages go with it;
- "tool": the model searches by itself with the search_documents tool, when it needs to. Its
  past searches stay in the conversation, so numbers go on from one answer to the next.
"""

import logging
import re
from typing import Any

import anyio
import httpx
from sqlalchemy import Engine
from sqlmodel import Session

from llamatch.crypto import SecretBox
from llamatch.document_search import Found, search_documents, words_of
from llamatch.documents import workspace_documents
from llamatch.embeddings import EmbeddingError
from llamatch.i18n import t
from llamatch.llm.base import ChatMessage
from llamatch.model_settings import estimate_tokens
from llamatch.models import Message, Workspace
from llamatch.tools import Tool, ToolError

logger = logging.getLogger(__name__)

TOOL_NAME = "search_documents"
SEARCH_TIMEOUT = 20.0  # seconds: an answer does not wait longer for the documents
SHORT_QUESTION = 12  # words: "et pour le garage ?" is searched with the question before it
NAMES_LISTED = 30  # documents named to a model that searches by itself
CONTEXT_SHARE = 4  # the passages take at most a quarter of the model's context

# Code is matched first, to be left alone: "[1]" is an index there.
CITATIONS = re.compile(r"```.*?(?:```|\Z)|`[^`\n]*`|[ \t]?\[(\d+(?:\s*,\s*\d+)*)\]", re.DOTALL)


class Sources:
    """The passages given to the model for one answer. `earlier`: those of the past answers
    that the model still sees ("tool" way)."""

    def __init__(self, earlier: list[dict[str, Any]] | None = None) -> None:
        self.earlier = {source["n"]: source for source in earlier or []}
        self.items: list[dict[str, Any]] = []
        self.error: str | None = None  # why the documents could not be searched

    def add(self, found: list[Found]) -> list[dict[str, Any]]:
        """Numbers the new passages; one already given keeps its number."""
        given = []
        for f in found:
            place = (f.document.public_id, f.passage.start)
            known = [*self.earlier.values(), *self.items]
            source = next((s for s in known if (s["document_id"], s["start"]) == place), None)
            if source is None or source["text"] != f.passage.text:
                source = {
                    "n": max((s["n"] for s in known), default=0) + 1,
                    "document_id": f.document.public_id,
                    "name": f.document.name,
                    "url": f.document.url,
                    "page": f.passage.page,
                    "heading": f.passage.heading,
                    "start": f.passage.start,
                    "text": f.passage.text,
                    "score": f.score,
                }
                self.items.append(source)
            given.append(source)
        return given

    def fit(self, max_context: int | None) -> None:
        """Leaves out the last passages when they take too much of the model's context."""
        if max_context is None:
            return
        while self.items and self.tokens() > max_context // CONTEXT_SHARE:
            self.items.pop()

    def tokens(self) -> int:
        return estimate_tokens({"role": "user", "content": self.prompt()}) if self.items else 0

    def prompt(self) -> str:
        """The passages and how to cite them, put before the question."""
        return "\n\n".join(
            [t("documents.prompt.intro"), as_text(self.items), t("documents.prompt.rules")]
        )

    def metadata(self, answer: str) -> dict[str, Any]:
        """What is kept with the answer: this answer's passages, and the earlier ones it cites."""
        cited = cited_numbers(answer)
        sources = [s for n, s in sorted(self.earlier.items()) if n in cited] + self.items
        return {
            **({"sources": sources} if sources else {}),
            **({"documents_error": self.error} if self.error else {}),
        }


def as_text(sources: list[dict[str, Any]]) -> str:
    return "\n\n".join(f"[{s['n']}] {place(s)}\n{s['text']}" for s in sources)


def place(source: dict[str, Any]) -> str:
    """contrat.pdf — page 2 — Résiliation"""
    page = source.get("page")
    parts = [source["name"], t("documents.page", page=page) if page else "", source["heading"]]
    return " — ".join(p for p in parts if p)


def cited_numbers(text: str) -> set[int]:
    return {int(n) for m in CITATIONS.finditer(text) if m[1] is not None for n in m[1].split(",")}


def without_citations(text: str, sources: list[dict[str, Any]]) -> str:
    """A past answer without the numbers of its passages: they are no longer given to the
    model, and the next answer has its own [1]."""
    known = {s.get("n") for s in sources}

    def cleaned(match: re.Match) -> str:
        if match[1] is None or not {int(n) for n in match[1].split(",")} <= known:
            return match[0]
        return ""

    return CITATIONS.sub(cleaned, text)


def sources_of(message: Message) -> list[dict[str, Any]]:
    stored = (message.meta or {}).get("sources")
    return stored if isinstance(stored, list) else []


def searched_by_model(message: Message) -> bool:
    """Its passages came from search_documents: they are still in the conversation. Those of
    the "auto" way are not sent again."""
    rounds = (message.meta or {}).get("tool_rounds") or []
    return any(c.get("name") == TOOL_NAME for r in rounds for c in r.get("calls", []))


def with_passages(messages: list[ChatMessage], prompt: str) -> None:
    """Puts the passages before the question, in the last message: what comes before does not
    change, so the server keeps what it has already read."""
    last = messages[-1]
    head = f"{prompt}\n\n"
    if isinstance(last["content"], list):  # with images…
        last["content"] = [{"type": "text", "text": head.rstrip()}, *last["content"]]
    else:
        last["content"] = head + (last["content"] or "")


def with_reminder(messages: list[ChatMessage]) -> None:
    """Tells the model again, right after the question, to search first. Measured with a 35B
    model and the long instructions of the artifacts: 12 searches out of 12 with it, 9 with
    the system prompt alone."""
    last = messages[-1]
    reminder = t("documents.tool.reminder")
    if isinstance(last["content"], list):
        last["content"] = [*last["content"], {"type": "text", "text": reminder}]
    else:
        last["content"] = f"{last['content'] or ''}\n\n{reminder}"


def has_documents(db: Session, workspace: Workspace) -> bool:
    return any(d.passages for d in workspace_documents(db, workspace.id))


def is_follow_up(question: str) -> bool:
    """Short, and more than "merci !": may only make sense with the question before it."""
    words = question.split()
    return len(words) <= SHORT_QUESTION and ("?" in question or len(words_of(question)) > 2)


async def consult(
    engine: Engine,
    workspace_id: int,
    question: str,
    previous: str | None,
    box: SecretBox,
    transport: httpx.AsyncBaseTransport | None,
) -> Sources:
    """The "auto" way: what the documents say about the question. `previous`: the question
    before it. Never stops the answer: a failure is said in Sources.error."""
    sources = Sources()
    try:
        with anyio.fail_after(SEARCH_TIMEOUT), Session(engine) as db:
            workspace = db.get(Workspace, workspace_id)
            found = await search_documents(db, workspace, question, box, transport)
            if not found and previous and is_follow_up(question):
                both = f"{previous[:500]}\n{question}"
                found = await search_documents(db, workspace, both, box, transport)
            sources.add(found)
    except EmbeddingError as exc:
        sources.error = str(exc)
    except TimeoutError:
        sources.error = t("documents.search_timeout")
    except Exception:
        logger.exception("The documents could not be searched")
        sources.error = t("documents.search_failed")
    return sources


def tool_note(db: Session, workspace: Workspace) -> str:
    """Told to the model that has search_documents: when to use it, and what there is to
    search (without the names, a model often answers that it cannot see the documents)."""
    names = [d.name for d in workspace_documents(db, workspace.id) if d.passages]
    lines = [f"- {' '.join(name.split())[:100]}" for name in names[:NAMES_LISTED]]
    if len(names) > NAMES_LISTED:
        lines.append("- …")
    return t("documents.tool.note") + "\n" + "\n".join(lines)


def search_tool(
    engine: Engine | None = None,
    workspace_id: int = 0,
    sources: Sources | None = None,
    box: SecretBox | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> Tool:
    """search_documents: limited to the workspace of the conversation, whatever the model asks.
    Without arguments: only its description, for the lists of tools."""

    async def run(arguments: dict[str, Any]) -> str:
        with Session(engine) as db:
            workspace = db.get(Workspace, workspace_id)
            if workspace is None:
                raise ToolError(t("documents.search_failed"))
            try:
                found = await search_documents(db, workspace, arguments["query"], box, transport)
            except EmbeddingError as exc:
                raise ToolError(str(exc)) from exc
            given = sources.add(found)
        if not given:
            return t("documents.tool.nothing")
        return f"{as_text(given)}\n\n{t('documents.prompt.rules')}"

    return Tool(
        name=TOOL_NAME,
        description=t("documents.tool.description"),
        parameters={
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": t("documents.tool.query"),
                    "minLength": 1,
                    "maxLength": 1000,
                }
            },
            "required": ["query"],
            "additionalProperties": False,
        },
        run=run,
        category="documents",
    )
