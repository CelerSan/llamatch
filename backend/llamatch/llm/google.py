"""Google's Gemini API (https://generativelanguage.googleapis.com/v1beta), with httpx: no SDK.

Differences with the OpenAI format, handled here:
- messages are "contents" with the roles "user" and "model", made of "parts";
- the system prompt is a separate "systemInstruction";
- images, sounds and videos are "inlineData" parts (Gemini reads all three);
- settings go in "generationConfig"; reasoning is asked with a thinking budget and comes
  back as parts marked "thought";
- the key is sent in the x-goog-api-key header (never in the address, so never in logs).
"""

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx

from llamatch.i18n import t
from llamatch.llm.base import (
    ChatMessage,
    ContentDelta,
    Done,
    Error,
    LLMProvider,
    ModelInfo,
    ProviderError,
    ReasoningDelta,
    StreamEvent,
    Usage,
)
from llamatch.llm.openai_compat import Timeouts, _int_or_none, _provider_message
from llamatch.net_guard import guarded, unreachable_message

DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
FINISH = {"STOP": "stop", "MAX_TOKENS": "length"}


class GeminiClient(LLMProvider):
    def __init__(
        self,
        base_url: str,
        api_key: str | None = None,
        timeouts: Timeouts | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeouts = timeouts or Timeouts()
        headers = {"Accept": "application/json"}
        if api_key:
            headers["x-goog-api-key"] = api_key
        self._client = httpx.AsyncClient(
            base_url=self.base_url,
            headers=headers,
            timeout=self.timeouts.httpx(),
            transport=guarded(transport),
            follow_redirects=False,
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def list_models(self) -> list[ModelInfo]:
        """Models that can write an answer (generateContent), every page. Gemini models read
        images, sounds and videos; their context size is announced (inputTokenLimit)."""
        models: list[ModelInfo] = []
        page: str | None = None
        while True:
            params = {"pageSize": 1000, **({"pageToken": page} if page else {})}
            data = await self._get_json("/models", params)
            for item in data.get("models") or []:
                if not isinstance(item, dict) or not isinstance(item.get("name"), str):
                    continue
                if "generateContent" not in (item.get("supportedGenerationMethods") or []):
                    continue
                model_id = item["name"].removeprefix("models/")
                multimodal = True if model_id.startswith("gemini") else None
                models.append(
                    ModelInfo(
                        id=model_id,
                        owned_by="google",
                        vision=multimodal,
                        video=multimodal,
                        audio=multimodal,
                        context_length=_int_or_none(item.get("inputTokenLimit")),
                    )
                )
            page = data.get("nextPageToken")
            if not page:
                break
        return sorted(models, key=lambda m: m.id)

    async def _get_json(self, path: str, params: dict[str, Any]) -> dict:
        try:
            response = await self._client.get(path, params=params)
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", t("llm.timeout_google")) from exc
        except httpx.TransportError as exc:
            raise ProviderError("unreachable", unreachable_message(exc)) from exc
        if response.status_code >= 400:
            raise ProviderError(*http_error(response))
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError("invalid", t("llm.invalid_google")) from exc
        if not isinstance(data, dict):
            raise ProviderError("invalid", t("llm.invalid_google"))
        return data

    async def stream_chat(
        self, messages: list[ChatMessage], model: str, params: dict[str, Any] | None = None
    ) -> AsyncIterator[StreamEvent]:
        body = request_body(messages, params or {})
        try:
            async with self._client.stream(
                "POST",
                f"/models/{model}:streamGenerateContent",
                params={"alt": "sse"},
                json=body,
                headers={"Accept": "text/event-stream"},
                timeout=self.timeouts.httpx_stream(),
            ) as response:
                if response.status_code >= 400:
                    await response.aread()
                    yield Error(*http_error(response))
                    return
                async for event in read_events(response):
                    yield event
        except httpx.TimeoutException:
            yield Error(
                "timeout",
                t("llm.silent", seconds=f"{self.timeouts.stream:g}"),
            )
        except (httpx.ConnectError, httpx.UnsupportedProtocol) as exc:
            yield Error("unreachable", unreachable_message(exc))
        except httpx.TransportError:
            yield Error("interrupted", t("llm.interrupted"))


def http_error(response: httpx.Response) -> tuple[str, str]:
    """Google says "API key not valid" with a 400: it is still a refused key."""
    code = response.status_code
    detail = _provider_message(response)
    suffix = t("llm.detail", detail=detail) if detail else ""
    if code in (401, 403) or "API key" in detail:
        return "auth", t("llm.key_refused") + suffix
    if code == 404:
        return "http", t("llm.model_not_found") + suffix
    if code == 429:
        return "rate_limit", t("llm.rate_limit_google") + suffix
    if code >= 500:
        return "server", t("llm.google_server_error", code=code) + suffix
    return "http", t("llm.refused", code=code) + suffix


# --- request ------------------------------------------------------------------------------


def request_body(messages: list[ChatMessage], params: dict[str, Any]) -> dict:
    system = "\n\n".join(text_of(m.get("content")) for m in messages if m.get("role") == "system")
    contents = [
        {"role": "model" if m["role"] == "assistant" else "user", "parts": parts(m.get("content"))}
        for m in messages
        if m.get("role") in ("user", "assistant")
    ]
    body: dict[str, Any] = {"contents": contents}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    config: dict[str, Any] = {}
    for ours, theirs in (
        ("temperature", "temperature"),
        ("top_p", "topP"),
        ("max_tokens", "maxOutputTokens"),
    ):
        if params.get(ours) is not None:
            config[theirs] = params[ours]
    if params.get("thinking_budget"):
        config["thinkingConfig"] = {
            "thinkingBudget": params["thinking_budget"],
            "includeThoughts": True,
        }
    elif params.get("thinking_budget") == 0:  # reasoning turned off (composer, step 32d)
        config["thinkingConfig"] = {"thinkingBudget": 0}
    if config:
        body["generationConfig"] = config
    return body


def text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    return "\n".join(
        p.get("text", "") for p in content or [] if isinstance(p, dict) and p.get("type") == "text"
    )


def parts(content: Any) -> list[dict[str, Any]]:
    """OpenAI-style content (a string or a list of parts) → Gemini parts."""
    if isinstance(content, str):
        return [{"text": content or " "}]
    result: list[dict[str, Any]] = []
    for part in content or []:
        if not isinstance(part, dict):
            continue
        kind = part.get("type")
        if kind == "text" and part.get("text"):
            result.append({"text": part["text"]})
        elif kind in ("image_url", "video_url"):
            url = (part.get(kind) or {}).get("url", "")
            header, _, data = url.partition(",")
            if header.startswith("data:") and ";base64" in header:
                mime = header.removeprefix("data:").split(";", 1)[0]
                result.append({"inlineData": {"mimeType": mime, "data": data}})
        elif kind == "input_audio":
            audio = part.get("input_audio") or {}
            mime = {"wav": "audio/wav", "mp3": "audio/mp3"}.get(audio.get("format"), "audio/wav")
            result.append({"inlineData": {"mimeType": mime, "data": audio.get("data", "")}})
    return result or [{"text": " "}]


# --- answer ------------------------------------------------------------------------------


async def read_events(response: httpx.Response) -> AsyncIterator[StreamEvent]:
    """Each server-sent event holds a piece of the answer; the last one says why it ended."""
    finish: str | None = None
    usage: dict = {}
    async for line in response.aiter_lines():
        if not line.startswith("data:"):
            continue
        try:
            chunk = json.loads(line[len("data:") :].strip())
        except ValueError:
            yield Error("invalid", t("llm.invalid_google"))
            return
        if not isinstance(chunk, dict):
            continue
        if chunk.get("error"):
            error = chunk["error"]
            message = error.get("message") if isinstance(error, dict) else str(error)
            yield Error("server", t("llm.model_error", message=message)[:400])
            return
        blocked = (chunk.get("promptFeedback") or {}).get("blockReason")
        if blocked:
            yield Error("http", t("llm.google_blocked", reason=blocked))
            return
        usage = chunk.get("usageMetadata") or usage
        for candidate in chunk.get("candidates") or []:
            for part in (candidate.get("content") or {}).get("parts") or []:
                text = part.get("text")
                if isinstance(text, str) and text:
                    yield ReasoningDelta(text) if part.get("thought") else ContentDelta(text)
            finish = candidate.get("finishReason") or finish
    if finish is None:
        yield Error("interrupted", t("llm.interrupted"))
        return
    if finish not in FINISH:  # SAFETY, RECITATION…: Google stopped the answer
        yield Error("http", t("llm.google_stopped", reason=finish))
        return
    prompt = _int_or_none(usage.get("promptTokenCount"))
    written = _int_or_none(usage.get("candidatesTokenCount"))
    thoughts = _int_or_none(usage.get("thoughtsTokenCount")) or 0
    yield Usage(
        prompt_tokens=prompt,
        completion_tokens=(written or 0) + thoughts if written is not None else None,
        total_tokens=_int_or_none(usage.get("totalTokenCount")),
    )
    yield Done(FINISH[finish])
