"""Text extraction from attached files, shared by attachments (step 29) and the RAG ingestion
(step 44): plain text and source code (29b), PDF, Word .docx and PowerPoint .pptx (29c).

Everything is local: no network, no external program. The kind of file is always read from
its content; the name only gives the language of code files."""

import math
from dataclasses import dataclass

from llamatch.extraction.documents import (
    DOCUMENT_TYPES,
    EXTENSIONS,
    ExtractionError,
    document_type,
    extract_document,
)
from llamatch.extraction.text import decode_text, type_of

__all__ = [
    "CHARS_PER_TOKEN",
    "DOCUMENT_TYPES",
    "EXTENSIONS",
    "Extracted",
    "ExtractionError",
    "estimate_tokens",
    "extract",
    "language_of",
]

CHARS_PER_TOKEN = 4  # same rough rule as model_settings.estimate_tokens


@dataclass(frozen=True)
class Extracted:
    text: str
    mime_type: str  # stored with the attachment
    language: str  # Markdown code block language ("" for plain text and documents)
    # PDF, Word, PowerPoint: the original file is kept, its text is stored beside it.
    document: bool = False


def extract(data: bytes, filename: str) -> Extracted | None:
    """The text of a file, or None when it is of a kind Llamatch does not read. Raises
    ExtractionError (French message) for a known kind that cannot be read (protected PDF,
    scanned PDF, damaged document, old Office format…)."""
    kind = document_type(data)
    if kind is not None:
        return Extracted(extract_document(data, kind), kind, "", document=True)
    text = decode_text(data)
    if text is None:
        return None
    mime_type, language = type_of(filename)
    return Extracted(text=text, mime_type=mime_type, language=language)


def language_of(filename: str) -> str:
    return type_of(filename)[1]


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN)
