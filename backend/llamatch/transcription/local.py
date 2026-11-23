"""Local transcription with faster-whisper (CPU, int8). The model folder comes from the image
(/opt/whisper/<model>, see backend/Dockerfile): nothing is downloaded while running.
faster-whisper is imported only when used: the image may be built without it
(WHISPER_MODEL=none)."""

import io
import threading
from pathlib import Path
from typing import Any

import anyio

from llamatch.i18n import t
from llamatch.transcription.base import Transcript, TranscriptionError

_models: dict[str, Any] = {}  # loaded once, kept for the life of the server
_lock = threading.Lock()  # one transcription at a time: they use every CPU core


def available_models(root: Path) -> list[str]:
    """Whisper models put in the image (folders holding a model.bin)."""
    if not root.is_dir():
        return []
    return sorted(p.name for p in root.iterdir() if (p / "model.bin").is_file())


class LocalWhisper:
    def __init__(self, model: str, root: Path) -> None:
        self.model = model
        self.root = root

    async def transcribe(self, data: bytes, filename: str, language: str | None) -> Transcript:
        return await anyio.to_thread.run_sync(self._run, data, language)

    def _load(self) -> Any:
        path = self.root / self.model
        if not (path / "model.bin").is_file():
            raise TranscriptionError(t("transcription.model_missing", model=self.model))
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise TranscriptionError(t("transcription.local_not_installed")) from exc
        if self.model not in _models:
            _models[self.model] = WhisperModel(
                str(path), device="cpu", compute_type="int8", local_files_only=True
            )
        return _models[self.model]

    def _run(self, data: bytes, language: str | None) -> Transcript:
        with _lock:
            model = self._load()
            try:
                segments, info = model.transcribe(
                    io.BytesIO(data), language=language or None, vad_filter=True
                )
                text = " ".join(s.text.strip() for s in segments if s.text.strip())
            except TranscriptionError:
                raise
            except Exception as exc:  # PyAV / CTranslate2 errors on a broken file
                raise TranscriptionError(t("transcription.audio_broken")) from exc
        return Transcript(
            text=text,
            language=getattr(info, "language", None),
            duration=getattr(info, "duration", None),
        )
