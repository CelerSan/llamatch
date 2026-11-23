from dataclasses import dataclass
from typing import Protocol


class TranscriptionError(Exception):
    """The audio could not be transcribed; the message is shown to the user (French)."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class Transcript:
    text: str
    language: str | None = None  # detected (or asked) language, e.g. "fr"
    duration: float | None = None  # seconds of audio


class Transcriber(Protocol):
    async def transcribe(self, data: bytes, filename: str, language: str | None) -> Transcript:
        """`language`: ISO code ("fr") or None to detect it."""
        ...
