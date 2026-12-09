"""Finds the artifacts a model writes in its answer, while the text arrives in pieces
(step 34). A tag may be split anywhere: "<arti" then "fact id=…".

The convention (explained to the model by llamatch/artifact_guide.py):

    <artifact id="art_x" type="html" title="…">content</artifact>

- `id` is optional: a known id makes a new version, anything else a new artifact (the
  caller decides, the parser only reads it);
- a self-closing `<artifact id="art_x" … />` is a mention of an existing artifact (the
  conversation history shows past artifacts that way, and a model may copy it);
- an opening tag never closed (answer stopped or cut) ends as an incomplete artifact.

Events, in order: ("text", str) for the answer itself, ("start", Opening), ("delta", str) for
the content, ("end", bool incomplete), ("mention", Opening).

Step 36a: the same reading serves `<visual title="…">…</visual>` (a visual shown in the
answer); `Opening.tag` says which tag was found. The parser looks only for the tags it is given.
Step 38: `<artifact_edit id="…">…</artifact_edit>` (targeted changes) is read the same way.
"""

import re
from dataclasses import dataclass
from typing import Literal

OPEN = "<artifact"
CLOSE = "</artifact>"
TAGS = ("artifact",)
MAX_TAG = 2000  # characters of an opening tag; longer: it was not one
_ATTRIBUTE = re.compile(r"""([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')""")


@dataclass(frozen=True)
class Opening:
    """The attributes of an opening (or self-closing) tag, as the model wrote them."""

    attributes: dict[str, str]
    tag: str = "artifact"

    def get(self, name: str) -> str | None:
        value = self.attributes.get(name)
        return value.strip() if value is not None else None


Event = (
    tuple[Literal["text"], str]
    | tuple[Literal["start"], Opening]
    | tuple[Literal["delta"], str]
    | tuple[Literal["end"], bool]
    | tuple[Literal["mention"], Opening]
)


def _partial_suffix(text: str, tag: str) -> int:
    """Length of the longest end of `text` that is the beginning of `tag` (0 if none)."""
    for size in range(min(len(text), len(tag) - 1), 0, -1):
        if tag.startswith(text[-size:]):
            return size
    return 0


def _tag_end(text: str) -> int:
    """Index of the ">" ending the tag that starts `text`, quotes respected; -1: not yet."""
    quote = ""
    for index, char in enumerate(text):
        if quote:
            if char == quote:
                quote = ""
        elif char in "\"'":
            quote = char
        elif char == ">":
            return index
    return -1


def parse_attributes(tag: str) -> dict[str, str]:
    """Attributes of `<artifact …>` (names in lower case; the first of a repeated one)."""
    found: dict[str, str] = {}
    for match in _ATTRIBUTE.finditer(tag):
        name = match.group(1).lower()
        if name not in found:
            found[name] = match.group(2) if match.group(2) is not None else match.group(3)
    return found


class ArtifactParser:
    def __init__(self, tags: tuple[str, ...] = TAGS) -> None:
        self._state: Literal["text", "inside"] = "text"
        self._buffer = ""
        self._opens = [(f"<{tag}", tag) for tag in tags]
        self._close = CLOSE  # of the tag being read

    @property
    def inside(self) -> bool:
        return self._state == "inside"

    def feed(self, text: str) -> list[Event]:
        out: list[Event] = []
        self._buffer += text
        while self._buffer:
            if self._state == "text":
                if not self._feed_text(out):
                    break
            elif not self._feed_inside(out):
                break
        return out

    def flush(self) -> list[Event]:
        """End of the stream: what is held back, and an unclosed artifact ends incomplete."""
        out: list[Event] = []
        if self._state == "inside":
            if self._buffer:
                out.append(("delta", self._buffer))
            out.append(("end", True))
        elif self._buffer:
            out.append(("text", self._buffer))
        self._state, self._buffer = "text", ""
        return out

    def _feed_text(self, out: list[Event]) -> bool:
        """Returns False when it must wait for more text."""
        found = [(self._buffer.find(o), o, tag) for o, tag in self._opens]
        found = [f for f in found if f[0] >= 0]
        if not found:
            keep = max(_partial_suffix(self._buffer, o) for o, _ in self._opens)
            self._emit_text(out, self._buffer[: len(self._buffer) - keep])
            self._buffer = self._buffer[len(self._buffer) - keep :]
            return False
        # At the same place, the longest name wins ("<artifact_edit" over "<artifact").
        index, opener, tag_name = min(found, key=lambda f: (f[0], -len(f[1])))
        self._emit_text(out, self._buffer[:index])
        self._buffer = self._buffer[index:]
        after = self._buffer[len(opener) : len(opener) + 1]
        if not after:
            return False  # "<artifact" alone: wait for the next character
        if not (after.isspace() or after in ">/"):  # "<artifacts", "<artifact_x"…
            self._emit_text(out, opener)
            self._buffer = self._buffer[len(opener) :]
            return True
        end = _tag_end(self._buffer)
        if end < 0:
            if len(self._buffer) > MAX_TAG:  # never closed: it was text after all
                self._emit_text(out, opener)
                self._buffer = self._buffer[len(opener) :]
                return True
            return False
        tag = self._buffer[: end + 1]
        self._buffer = self._buffer[end + 1 :]
        opening = Opening(parse_attributes(tag[len(opener) : -1]), tag_name)
        if tag[:-1].rstrip().endswith("/"):
            out.append(("mention", opening))
        else:
            out.append(("start", opening))
            self._state = "inside"
            self._close = f"</{tag_name}>"
        return True

    def _feed_inside(self, out: list[Event]) -> bool:
        index = self._buffer.find(self._close)
        if index < 0:
            keep = _partial_suffix(self._buffer, self._close)
            ready = self._buffer[: len(self._buffer) - keep]
            if ready:
                out.append(("delta", ready))
            self._buffer = self._buffer[len(ready) :]
            return False
        if index:
            out.append(("delta", self._buffer[:index]))
        out.append(("end", False))
        self._buffer = self._buffer[index + len(self._close) :]
        self._state = "text"
        return True

    @staticmethod
    def _emit_text(out: list[Event], text: str) -> None:
        if not text:
            return
        if out and out[-1][0] == "text":
            out[-1] = ("text", out[-1][1] + text)  # type: ignore[operator]
        else:
            out.append(("text", text))
