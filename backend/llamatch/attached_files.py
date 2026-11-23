"""Text and code files attached to a message, as the model reads them: each file in a Markdown
code block, before the user's own text, cut down when it does not fit the model's context."""

import math
import re
from dataclasses import dataclass

from llamatch.extraction import CHARS_PER_TOKEN, estimate_tokens, language_of
from llamatch.i18n import t

# Answer budget kept free when the model's settings do not set max_tokens.
DEFAULT_ANSWER_RESERVE = 4096
# Room for the note added to a cut file (its numbers included).
NOTE_CHARS = 130


@dataclass(frozen=True)
class AttachedText:
    name: str
    text: str
    # How the model is told what this is: None for a file (« Fichier joint »), else e.g. the
    # transcription of an audio file (already in the user's language).
    label: str | None = None


@dataclass(frozen=True)
class Truncation:
    """A file cut down to fit the context (sent to the interface in the answer's metadata)."""

    name: str
    kept_tokens: int
    total_tokens: int

    def as_dict(self) -> dict[str, object]:
        return {
            "name": self.name,
            "kept_tokens": self.kept_tokens,
            "total_tokens": self.total_tokens,
        }


def files_budget(max_context: int | None, max_tokens: int | None, used_tokens: int) -> int | None:
    """Tokens left for the files of one message: the context, minus the answer's budget and
    what the rest of the request already uses. None: no known limit."""
    if not max_context:
        return None
    reserve = max_tokens or min(DEFAULT_ANSWER_RESERVE, max_context // 4)
    return max(0, max_context - reserve - used_tokens)


def fit(files: list[AttachedText], budget: int | None) -> tuple[list[str], list[Truncation]]:
    """Each file's text, cut so that all of them fit `budget` tokens. Small files are kept
    whole; the space left is shared equally among the bigger ones."""
    texts = [f.text for f in files]
    if budget is None:
        return texts, []
    # What surrounds each file (its name, the code block, the blank line after it) counts too.
    frame = sum(len(file_block(f.name, "", f.label)) + 2 for f in files)
    if sum(len(piece) for piece in texts) + frame <= budget * CHARS_PER_TOKEN:
        return texts, []
    allowed = [0] * len(files)
    remaining = max(0, budget * CHARS_PER_TOKEN - frame - NOTE_CHARS * len(files))
    order = sorted(range(len(files)), key=lambda i: len(texts[i]))
    for position, index in enumerate(order):
        share = remaining // (len(order) - position)
        allowed[index] = min(len(texts[index]), share)
        remaining -= allowed[index]
    kept: list[str] = []
    cuts: list[Truncation] = []
    for file, text, limit in zip(files, texts, allowed, strict=True):
        if limit >= len(text):
            kept.append(text)
            continue
        cut = text[:limit]
        newline = cut.rfind("\n")
        if newline > limit * 0.8:  # end on a whole line when it costs little
            cut = cut[:newline]
        kept_tokens, total = math.floor(len(cut) / CHARS_PER_TOKEN), estimate_tokens(text)
        kept.append(f"{cut}\n" + t("chat.file_cut", kept=kept_tokens, total=total))
        cuts.append(Truncation(file.name, kept_tokens, total))
    return kept, cuts


def file_block(name: str, text: str, label: str | None = None) -> str:
    """The file as the model reads it: its name, then its text in a code block whose fence is
    longer than any run of backticks inside the file."""
    longest = max((len(run) for run in re.findall(r"`+", text)), default=0)
    fence = "`" * max(3, longest + 1)
    language = language_of(name) if label is None else ""
    return f"{label or t('chat.attached_file')} : {name}\n{fence}{language}\n{text}\n{fence}"


def with_files(content: str, files: list[AttachedText], texts: list[str]) -> str:
    """The message sent to the model: the files first, then the user's own text."""
    blocks = [file_block(f.name, piece, f.label) for f, piece in zip(files, texts, strict=True)]
    return "\n\n".join([*blocks, content] if content else blocks)
