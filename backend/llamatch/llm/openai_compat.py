"""Asynchronous client for OpenAI-compatible APIs (llama.cpp, Ollama, vLLM, LM Studio, OpenAI…).

Errors are turned into ProviderError (or an Error stream event) with a clear French message
for the interface."""

import json
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

import httpx

from llamatch.i18n import t
from llamatch.llm import capabilities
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
    ToolCall,
    Usage,
)
from llamatch.llm.think import ThinkParser
from llamatch.net_guard import guarded, unreachable_message

__all__ = ["ModelInfo", "OpenAICompatClient", "ProviderError", "Timeouts", "test_connection"]

# Fields that stream_chat sets itself: the caller's params cannot override them. A thinking
# budget is a Llamatch setting for Anthropic and Google: never sent to these servers.
RESERVED_PARAMS = {"model", "messages", "stream", "stream_options", "thinking_budget"}


@dataclass(frozen=True)
class Timeouts:
    connect: float = 10.0
    request: float = 30.0  # short requests (list of models)
    # Streaming: longest silence allowed between two pieces (a big prompt on a local model
    # can take minutes before the first word).
    stream: float = 300.0

    def httpx(self) -> httpx.Timeout:
        return httpx.Timeout(self.request, connect=self.connect)

    def httpx_stream(self) -> "httpx.Timeout":
        return httpx.Timeout(self.request, connect=self.connect, read=self.stream)


class OpenAICompatClient(LLMProvider):
    def __init__(
        self,
        base_url: str,
        api_key: str | None = None,
        timeouts: Timeouts | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeouts = timeouts or Timeouts()
        self._props: dict | None = None  # llama.cpp /props, read once
        headers = {"Accept": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        self._client = httpx.AsyncClient(
            base_url=self.base_url,
            headers=headers,
            timeout=self.timeouts.httpx(),
            transport=guarded(transport),
            follow_redirects=False,
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _get_json(self, path: str) -> object:
        try:
            response = await self._client.get(path)
        except httpx.TimeoutException as exc:
            seconds = self._timeout_for(exc)
            raise ProviderError(
                "timeout", t("llm.timeout_seconds", seconds=f"{seconds:g}")
            ) from exc
        except httpx.TransportError as exc:  # connection refused, DNS failure, TLS error…
            raise ProviderError("unreachable", unreachable_message(exc)) from exc

        if response.status_code in (401, 403):
            raise ProviderError("auth", t("llm.key_refused"))
        if response.status_code == 404:
            raise ProviderError(
                "http",
                t("llm.not_found_v1"),
            )
        if response.status_code >= 400:
            raise ProviderError("http", t("llm.server_error_code", code=response.status_code))
        try:
            return response.json()
        except ValueError as exc:
            raise ProviderError("invalid", t("llm.invalid_openai")) from exc

    async def prompt_tokens(self, model: str, content: list[dict[str, Any]]) -> int:
        """How many tokens the server reads for one user message (answer of one token): used
        to measure what a video costs (llamatch/video_cost.py)."""
        body = {
            "model": model,
            "messages": [{"role": "user", "content": content}],
            "max_tokens": 1,
            "stream": False,
        }
        try:
            response = await self._client.post(
                "/chat/completions", json=body, timeout=self.timeouts.httpx_stream()
            )
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", t("llm.timeout")) from exc
        except httpx.TransportError as exc:
            raise ProviderError("unreachable", unreachable_message(exc)) from exc
        if response.status_code >= 400:
            raise ProviderError(*_http_error(response))
        try:
            tokens = response.json()["usage"]["prompt_tokens"]
        except (ValueError, KeyError, TypeError) as exc:
            raise ProviderError("invalid", t("llm.no_usage_field")) from exc
        if not isinstance(tokens, int):
            raise ProviderError("invalid", t("llm.no_usage"))
        return tokens

    async def embeddings(self, model: str, texts: list[str]) -> list[list[float]]:
        """One vector per text, in the same order (POST /embeddings, step 45)."""
        try:
            response = await self._client.post(
                "/embeddings",
                json={"model": model, "input": texts, "encoding_format": "float"},
                timeout=self.timeouts.httpx_stream(),
            )
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", t("llm.timeout")) from exc
        except httpx.TransportError as exc:
            raise ProviderError("unreachable", unreachable_message(exc)) from exc
        if response.status_code >= 400:
            raise ProviderError(*_http_error(response))
        try:
            data = sorted(response.json()["data"], key=lambda item: item["index"])
            vectors = [[float(value) for value in item["embedding"]] for item in data]
        except (ValueError, KeyError, TypeError) as exc:
            raise ProviderError("invalid", t("embeddings.invalid")) from exc
        if len(vectors) != len(texts) or len({len(vector) for vector in vectors}) != 1:
            raise ProviderError("invalid", t("embeddings.invalid"))
        return vectors

    async def speech(
        self, model: str, voice: str, text: str, speed: float = 1.0
    ) -> tuple[bytes, str]:
        """Reads `text` aloud with POST /audio/speech; returns the audio and its media type."""
        body = {
            "model": model,
            "voice": voice,
            "input": text,
            "speed": speed,
            "response_format": "mp3",
        }
        try:
            response = await self._client.post(
                "/audio/speech",
                json=body,
                headers={"Accept": "audio/*, application/json"},
                timeout=self.timeouts.httpx_stream(),
            )
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", t("llm.timeout_speech")) from exc
        except httpx.TransportError as exc:
            raise ProviderError("unreachable", unreachable_message(exc)) from exc
        if response.status_code >= 400:
            raise ProviderError(*_http_error(response))
        media_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
        if not response.content or not (
            media_type.startswith("audio/") or media_type == "application/octet-stream"
        ):
            raise ProviderError("invalid", t("llm.no_sound"))
        if media_type == "application/octet-stream":
            media_type = "audio/mpeg"
        return response.content, media_type

    def _timeout_for(self, exc: httpx.TimeoutException) -> float:
        if isinstance(exc, httpx.ConnectTimeout):
            return self.timeouts.connect
        return self.timeouts.request

    async def list_models(self) -> list[ModelInfo]:
        """Models of the server, with the capabilities it announces (see capabilities.py):
        from `/v1/models`, then — when still unknown — llama.cpp's `/props` or Ollama's
        `/api/show`."""
        data = await self._get_json("/models")
        items = data.get("data") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise ProviderError("invalid", t("llm.invalid_openai"))
        listed = capabilities.from_models_list(data)
        models: list[ModelInfo] = []
        for item in items:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            model_id = str(item["id"])
            found = capabilities.from_model_item(item).merge(
                listed.get(model_id, capabilities.Capabilities())
            )
            found = await self._probe(model_id, item.get("owned_by"), found)
            models.append(
                ModelInfo(
                    id=model_id,
                    owned_by=item.get("owned_by"),
                    vision=found.vision,
                    video=found.video,
                    audio=found.audio,
                    context_length=found.context_length,
                )
            )
        return sorted(models, key=lambda m: m.id.lower())

    def _root(self) -> str:
        """The server's address without the "/v1" of the OpenAI API."""
        return self.base_url.removesuffix("/v1")

    async def _optional_json(self, method: str, path: str, body: Any = None) -> dict | None:
        """A server-specific call that may not exist: None on any failure."""
        try:
            response = await self._client.request(
                method, f"{self._root()}{path}", json=body, timeout=self.timeouts.connect
            )
            data = response.json() if response.status_code == 200 else None
        except (httpx.HTTPError, ValueError):
            return None
        return data if isinstance(data, dict) else None

    async def _probe(
        self, model_id: str, owned_by: Any, found: capabilities.Capabilities
    ) -> capabilities.Capabilities:
        if found.complete:
            return found
        if owned_by == "llamacpp":
            if self._props is None:
                self._props = await self._optional_json("GET", "/props") or {}
            return found.merge(capabilities.from_llamacpp_props(self._props))
        if owned_by == "library":  # Ollama
            show = await self._optional_json("POST", "/api/show", {"model": model_id})
            return found.merge(capabilities.from_ollama_show(show or {}))
        return found

    # --- streaming chat --------------------------------------------------------

    async def stream_chat(
        self, messages: list[ChatMessage], model: str, params: dict[str, Any] | None = None
    ) -> AsyncIterator[StreamEvent]:
        body = {k: v for k, v in (params or {}).items() if k not in RESERVED_PARAMS}
        body.update(
            model=model,
            messages=messages,
            stream=True,
            stream_options={"include_usage": True},
        )
        try:
            async with self._client.stream(
                "POST",
                "/chat/completions",
                json=body,
                headers={"Accept": "text/event-stream"},
                timeout=self.timeouts.httpx_stream(),
            ) as response:
                if response.status_code >= 400:
                    await response.aread()
                    yield Error(*_http_error(response))
                    return
                async for event in _read_events(response):
                    yield event
        except httpx.TimeoutException as exc:
            seconds = (
                self.timeouts.connect
                if isinstance(exc, httpx.ConnectTimeout)
                else self.timeouts.stream
            )
            yield Error(
                "timeout",
                t("llm.silent", seconds=f"{seconds:g}"),
            )
        except (httpx.ConnectError, httpx.UnsupportedProtocol) as exc:
            yield Error("unreachable", unreachable_message(exc))
        except httpx.TransportError:  # connection lost while streaming
            yield Error("interrupted", t("llm.interrupted"))


def _provider_message(response: httpx.Response) -> str:
    """The error message sent by the provider, if any (shortened)."""
    try:
        data = response.json()
    except ValueError:
        return ""
    error = data.get("error") if isinstance(data, dict) else None
    message = error.get("message") if isinstance(error, dict) else error
    if not isinstance(message, str) and isinstance(data, dict):
        message = data.get("detail") or data.get("message")
    return message.strip()[:300] if isinstance(message, str) else ""


def _http_error(response: httpx.Response) -> tuple[str, str]:
    code = response.status_code
    detail = _provider_message(response)
    suffix = t("llm.detail", detail=detail) if detail else ""
    if code in (401, 403):
        return "auth", t("llm.key_refused") + suffix
    if code == 404:
        return "http", t("llm.model_not_found") + suffix
    if code == 429:
        return "rate_limit", t("llm.rate_limit") + suffix
    if code >= 500:
        return "server", t("llm.model_server_error", code=code) + suffix
    return "http", t("llm.refused", code=code) + suffix


def _int_or_none(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


async def _read_events(response: httpx.Response) -> AsyncIterator[StreamEvent]:
    """Turns the server-sent events of an OpenAI stream into Llamatch events."""
    parser = ThinkParser()
    finish_reason: str | None = None
    # Tool calls arrive in pieces (by index): id and name first, then the arguments' text.
    calls: dict[int, dict[str, str]] = {}

    def tool_calls() -> list[StreamEvent]:
        return [
            ToolCall(
                id=c.get("id") or f"call_{index}",
                name=c.get("name", ""),
                arguments=c.get("arguments", ""),
            )
            for index, c in sorted(calls.items())
            if c.get("name")
        ]

    def pieces(found: list[tuple[str, str]]) -> list[StreamEvent]:
        return [
            ReasoningDelta(text) if kind == "reasoning" else ContentDelta(text)
            for kind, text in found
        ]

    async for line in response.aiter_lines():
        if not line.startswith("data:"):
            continue  # blank separators, ": keep-alive" comments, "event:" lines
        data = line[len("data:") :].strip()
        if data == "[DONE]":
            for event in pieces(parser.flush()) + tool_calls():
                yield event
            yield Done(finish_reason)
            return
        try:
            chunk = json.loads(data)
        except ValueError:
            for event in pieces(parser.flush()):
                yield event
            yield Error("invalid", t("llm.invalid_openai"))
            return
        if not isinstance(chunk, dict):
            continue
        if chunk.get("error"):
            for event in pieces(parser.flush()):
                yield event
            error = chunk["error"]
            message = error.get("message") if isinstance(error, dict) else str(error)
            yield Error("server", t("llm.model_error", message=message)[:400])
            return
        usage = chunk.get("usage")
        if isinstance(usage, dict):
            yield Usage(
                prompt_tokens=_int_or_none(usage.get("prompt_tokens")),
                completion_tokens=_int_or_none(usage.get("completion_tokens")),
                total_tokens=_int_or_none(usage.get("total_tokens")),
            )
        for choice in chunk.get("choices") or []:
            if not isinstance(choice, dict) or choice.get("index", 0) != 0:
                continue
            delta = choice.get("delta") or {}
            # llama.cpp / DeepSeek: reasoning_content; vLLM / OpenRouter: reasoning.
            reasoning = delta.get("reasoning_content") or delta.get("reasoning")
            if isinstance(reasoning, str) and reasoning:
                yield ReasoningDelta(reasoning)
            content = delta.get("content")
            if isinstance(content, str) and content:
                for event in pieces(parser.feed(content)):
                    yield event
            for piece in delta.get("tool_calls") or []:
                if not isinstance(piece, dict):
                    continue
                call = calls.setdefault(_int_or_none(piece.get("index")) or 0, {})
                if piece.get("id"):
                    call["id"] = str(piece["id"])
                function = piece.get("function") or {}
                if function.get("name"):
                    call["name"] = str(function["name"])
                if isinstance(function.get("arguments"), str):
                    call["arguments"] = call.get("arguments", "") + function["arguments"]
            if choice.get("finish_reason"):
                finish_reason = choice["finish_reason"]

    # The stream ended without [DONE].
    for event in pieces(parser.flush()):
        yield event
    if finish_reason is not None:
        for event in tool_calls():
            yield event  # some servers omit [DONE]: the answer is complete
        yield Done(finish_reason)
    else:
        yield Error("interrupted", t("llm.interrupted"))


@dataclass(frozen=True)
class ConnectionReport:
    ok: bool
    duration_ms: int
    model_count: int = 0
    error: str | None = None


async def test_connection(client: LLMProvider) -> tuple[ConnectionReport, list[ModelInfo]]:
    start = time.perf_counter()
    try:
        models = await client.list_models()
    except ProviderError as exc:
        elapsed = int((time.perf_counter() - start) * 1000)
        return ConnectionReport(ok=False, duration_ms=elapsed, error=exc.message), []
    elapsed = int((time.perf_counter() - start) * 1000)
    return ConnectionReport(ok=True, duration_ms=elapsed, model_count=len(models)), models
