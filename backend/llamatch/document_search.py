"""Searches the documents of a workspace (step 46): by meaning (vectors) and by words together.

Each passage gets a score from 0 to 1: how close its meaning is to the question, plus the share
of the question's words it holds. Every result is checked against the database: only documents
of this workspace and of its owner are ever returned."""

import asyncio
import math
import re
import unicodedata
from contextlib import aclosing
from dataclasses import dataclass

import httpx
from sqlmodel import Session

from llamatch import document_settings, vector_store
from llamatch.crypto import SecretBox
from llamatch.documents import workspace_documents
from llamatch.models import Document, Workspace
from llamatch.vector_store import StoredPassage

CANDIDATES = 40  # taken from each of the two searches before sorting
MAX_QUESTION = 4000  # characters: beyond, embedding models cut the text anyway
MEANING, WORDS = 0.7, 0.3  # their share in the score


@dataclass(frozen=True)
class Found:
    document: Document
    passage: StoredPassage
    score: float


async def search_documents(
    db: Session,
    workspace: Workspace,
    question: str,
    box: SecretBox,
    transport: httpx.AsyncBaseTransport | None = None,
    *,
    limit: int | None = None,
    min_score: float | None = None,
) -> list[Found]:
    """Best first; nothing when the workspace does not index its documents. `limit` and
    `min_score`: those of the workspace by default. Raises EmbeddingError."""
    settings = document_settings.load(workspace)
    limit = settings.results if limit is None else limit
    min_score = settings.min_score if min_score is None else min_score
    question = question.strip()[:MAX_QUESTION]
    # Documents being indexed again, or not at all, are left out.
    documents = {
        d.public_id: d
        for d in workspace_documents(db, workspace.id)
        if d.user_id == workspace.user_id and d.passages and d.index_key == settings.index_key
    }
    if not question or not documents or settings.index_key is None:
        return []
    embedder = document_settings.make_embedder(db, workspace.user_id, settings, box, transport)
    async with aclosing(embedder):
        vector = await embedder.query(question)
    candidates = await asyncio.to_thread(
        vector_store.search, embedder.key, workspace.public_id, vector, question, CANDIDATES
    )
    candidates = [c for c in candidates if c.passage.document in documents]
    shares = _word_shares(question, [c.passage for c in candidates])
    low, high = embedder.scale
    found = []
    for candidate, share in zip(candidates, shares, strict=True):
        meaning = min(1.0, max(0.0, (candidate.similarity - low) / (high - low)))
        score = MEANING * meaning + WORDS * share
        if score >= min_score:
            passage = candidate.passage
            found.append(Found(documents[passage.document], passage, round(score, 3)))
    found.sort(key=lambda f: (-f.score, f.document.id, f.passage.position))
    return found[:limit]


def words_of(text: str) -> set[str]:
    """Its words of three letters or more, and its numbers, without accents nor capitals."""
    plain = "".join(
        c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c)
    )
    return {w for w in re.findall(r"\w+", plain) if len(w) > 2 or any(map(str.isdigit, w))}


def _word_shares(question: str, passages: list[StoredPassage]) -> list[float]:
    """For each passage, the share of the question's words it holds. A word found in few
    passages weighs more than one found everywhere ("dans", "pour")."""
    asked = words_of(question)
    held = [words_of(f"{p.heading} {p.text}") & asked for p in passages]
    total = len(passages)
    weights = {w: math.log(1 + total / (1 + sum(w in h for h in held))) for w in asked}
    whole = sum(weights.values())
    return [sum(weights[w] for w in h) / whole if whole else 0.0 for h in held]
