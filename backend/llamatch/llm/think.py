"""Separates the reasoning written between <think> and </think> from the answer, while the
text arrives in pieces (a tag may be split: "<thi" then "nk>").

Rules:
- `<think>` opens a reasoning block only before the answer has started (leading whitespace
  aside): later on, "<think>" is ordinary text (the model may be talking about the tag);
- an unclosed block at the end of the stream stays reasoning (interrupted answer);
- whitespace around the tags is removed (the "\\n" after <think>, the "\\n\\n" after
  </think>…) so the reasoning and the answer start and end cleanly.
"""

from typing import Literal

OPEN = "<think>"
CLOSE = "</think>"

Kind = Literal["reasoning", "content"]
Piece = tuple[Kind, str]


def _partial_suffix(text: str, tag: str) -> int:
    """Length of the longest end of `text` that is the beginning of `tag` (0 if none)."""
    for size in range(min(len(text), len(tag) - 1), 0, -1):
        if tag.startswith(text[-size:]):
            return size
    return 0


class ThinkParser:
    def __init__(self) -> None:
        # "start": the answer has not started (a <think> may come); "think": inside a block;
        # "content": the answer has started.
        self._state: Literal["start", "think", "content"] = "start"
        self._buffer = ""  # text not classified yet (maybe the beginning of a tag)
        self._held = ""  # trailing whitespace held back: dropped if a tag follows
        self._fresh = False  # at the start of a reasoning block (strip leading whitespace)

    def feed(self, text: str) -> list[Piece]:
        out: list[Piece] = []
        self._buffer += text
        while True:
            if self._state == "start":
                rest = self._buffer.lstrip()
                if not rest:
                    self._buffer = ""
                    return out
                if rest.startswith(OPEN):
                    self._state, self._buffer, self._fresh = "think", rest[len(OPEN) :], True
                    continue
                if OPEN.startswith(rest):
                    self._buffer = rest  # "<thi": wait for more
                    return out
                self._state, self._buffer = "content", rest
                continue

            if self._state == "think":
                index = self._buffer.find(CLOSE)
                if index >= 0:
                    self._emit(out, "reasoning", self._buffer[:index])
                    self._held = ""  # whitespace before </think> is dropped
                    self._state, self._buffer = "start", self._buffer[index + len(CLOSE) :]
                    continue
                keep = _partial_suffix(self._buffer, CLOSE)
                ready = self._buffer[: len(self._buffer) - keep]
                self._buffer = self._buffer[len(ready) :]
                self._emit(out, "reasoning", ready)
                return out

            self._emit(out, "content", self._buffer)
            self._buffer = ""
            return out

    def flush(self) -> list[Piece]:
        """End of the stream: returns the text still held back."""
        out: list[Piece] = []
        if self._state == "start" and self._buffer:  # e.g. the answer was just "<thi"
            self._state = "content"
            self._emit(out, "content", self._buffer)
        elif self._state == "think":
            self._emit(out, "reasoning", self._buffer)
        if self._state == "content" and self._held:
            out.append(("content", self._held))
        self._buffer = self._held = ""
        return out

    def _emit(self, out: list[Piece], kind: Kind, text: str) -> None:
        if kind == "reasoning" and self._fresh:
            text = text.lstrip()
            if not text:
                return
            self._fresh = False
        text = self._held + text
        body = text.rstrip()
        self._held = text[len(body) :]
        if body:
            if out and out[-1][0] == kind:
                out[-1] = (kind, out[-1][1] + body)
            else:
                out.append((kind, body))
