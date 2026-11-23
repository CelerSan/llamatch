"""Transcription through an OpenAI-compatible server: POST <address>/audio/transcriptions
(multipart: the file, the model, optionally the language)."""

import httpx

from llamatch.i18n import t
from llamatch.llm.openai_compat import _http_error
from llamatch.net_guard import guarded, unreachable_message
from llamatch.transcription.base import Transcript, TranscriptionError

TIMEOUT = httpx.Timeout(600.0, connect=10.0)  # a long recording takes time


class ApiWhisper:
    def __init__(
        self,
        base_url: str,
        api_key: str | None,
        model: str,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.transport = transport

    async def transcribe(self, data: bytes, filename: str, language: str | None) -> Transcript:
        headers = {"Accept": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        form = {"model": self.model, "response_format": "json"}
        if language:
            form["language"] = language
        try:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                headers=headers,
                timeout=TIMEOUT,
                transport=guarded(self.transport),
                follow_redirects=False,
            ) as client:
                response = await client.post(
                    "/audio/transcriptions", data=form, files={"file": (filename, data)}
                )
        except httpx.TimeoutException as exc:
            raise TranscriptionError(t("transcription.timeout")) from exc
        except httpx.TransportError as exc:
            raise TranscriptionError(
                unreachable_message(exc, t("transcription.unreachable"))
            ) from exc
        if response.status_code >= 400:
            raise TranscriptionError(_http_error(response)[1])
        try:
            body = response.json()
            text = body["text"]
        except (ValueError, KeyError, TypeError) as exc:
            raise TranscriptionError(t("transcription.unexpected")) from exc
        if not isinstance(text, str):
            raise TranscriptionError(t("transcription.unexpected"))
        language = body.get("language") if isinstance(body.get("language"), str) else None
        duration = body.get("duration") if isinstance(body.get("duration"), int | float) else None
        return Transcript(text=text.strip(), language=language, duration=duration)
