"""Automatic conversation titles, written by the model after the first answer.

If the model fails (error, timeout, empty or unusable text), the title is made of the first
words of the question.
"""

import asyncio
import re

from llamatch.i18n import t
from llamatch.llm.base import ContentDelta, Error, LLMProvider

# The fake LLM (fake_llm/app.py) recognises this start to answer with a predictable title.
TITLE_INSTRUCTION = (
    "Donne un titre très court (5 mots maximum) à cette conversation, dans la langue de la "
    "conversation. Réponds uniquement par le titre, sans guillemets ni ponctuation finale."
)
TITLE_TIMEOUT = 45.0  # seconds; a local model may think before answering
MAX_TITLE = 60  # characters
EXCERPT = 1500  # characters of the question and of the answer given to the model


def title_request(question: str, answer: str) -> list[dict[str, str]]:
    return [
        {
            "role": "user",
            "content": (
                f"{TITLE_INSTRUCTION}\n\nQuestion : {question[:EXCERPT]}\n\n"
                f"Réponse : {answer[:EXCERPT]}"
            ),
        }
    ]


def _shorten(text: str, max_words: int, max_chars: int = MAX_TITLE) -> str:
    words = text.split()[:max_words]
    title = " ".join(words)
    if len(title) > max_chars:
        title = title[: max_chars - 1].rstrip() + "…"
    return title


def clean_title(text: str) -> str | None:
    """The model's answer turned into a title: first non-empty line, without reasoning,
    "Titre :", quotes, Markdown marks or final punctuation. None if nothing usable is left."""
    text = re.sub(r"<think>.*?(</think>|$)", "", text, flags=re.DOTALL)
    line = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    marks = " \t*#_`\"'«»“”‘’"
    line = line.strip(marks)
    line = re.sub(r"^(titre|title)\s*:\s*", "", line, flags=re.IGNORECASE)
    line = line.strip(marks).strip()
    line = re.sub(r"[\s.!?;:,…]+$", "", line).strip(" \"'«»“”")
    if not line:
        return None
    return _shorten(line, max_words=8)


def fallback_title(question: str) -> str:
    """The first words of the question (used when the model gives no title)."""
    return _shorten(" ".join(question.split()), max_words=6) or t("conversations.default_title")


async def generate_title(client: LLMProvider, model: str, question: str, answer: str) -> str:
    """Asks the model for a short title; falls back to the first words of the question."""

    async def ask() -> str | None:
        parts: list[str] = []
        async for event in client.stream_chat(title_request(question, answer), model):
            if isinstance(event, ContentDelta):
                parts.append(event.text)
            elif isinstance(event, Error):
                return None
        return clean_title("".join(parts))

    try:
        title = await asyncio.wait_for(ask(), TITLE_TIMEOUT)
    except TimeoutError:
        title = None
    return title or fallback_title(question)
