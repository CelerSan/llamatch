"""Anthropic's own API (Messages API, https://api.anthropic.com/v1), with httpx: no SDK.

Differences with the OpenAI format, handled here:
- the system prompt is a top-level "system" field, not a message;
- images are {"type": "image", "source": {"type": "base64", …}} blocks;
- an answer is streamed as typed events (content_block_delta with text_delta or
  thinking_delta…); reasoning ("extended thinking") is asked with a token budget;
- max_tokens is required.
Sounds and videos are not read by Claude: they are replaced by a short note (their
transcription, if any, is already in the text)."""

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
from llamatch.llm.openai_compat import Timeouts, _http_error, _int_or_none
from llamatch.net_guard import guarded, unreachable_message

DEFAULT_BASE_URL = "https://api.anthropic.com/v1"
API_VERSION = "2023-06-01"
DEFAULT_MAX_TOKENS = 8192  # required by the API; the model's settings may choose another


class AnthropicClient(LLMProvider):
    def __init__(
        self,
        base_url: str,
        api_key: str | None = None,
        timeouts: Timeouts | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeouts = timeouts or Timeouts()
        headers = {"Accept": "application/json", "anthropic-version": API_VERSION}
        if api_key:
            headers["x-api-key"] = api_key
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
        """Claude models (GET /models, every page). All of them read images."""
        models: list[ModelInfo] = []
        after: str | None = None
        while True:
            params = {"limit": 1000, **({"after_id": after} if after else {})}
            data = await self._get_json("/models", params)
            for item in data.get("data") or []:
                if isinstance(item, dict) and isinstance(item.get("id"), str):
                    models.append(
                        ModelInfo(
                            id=item["id"],
                            owned_by="anthropic",
                            vision=True,
                            video=False,
                            audio=False,
                            context_length=_int_or_none(item.get("max_input_tokens")),
                        )
                    )
            if not data.get("has_more") or not data.get("last_id"):
                break
            after = data["last_id"]
        return sorted(models, key=lambda m: m.id)

    async def _get_json(self, path: str, params: dict[str, Any]) -> dict:
        try:
            response = await self._client.get(path, params=params)
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", t("llm.timeout_anthropic")) from exc
        except httpx.TransportError as exc:
            raise ProviderError("unreachable", unreachable_message(exc)) from exc
        if response.status_code >= 400:
            raise ProviderError(*_http_error(response))
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError("invalid", t("llm.invalid_anthropic")) from exc
        if not isinstance(data, dict):
            raise ProviderError("invalid", t("llm.invalid_anthropic"))
        return data

    async def stream_chat(
        self, messages: list[ChatMessage], model: str, params: dict[str, Any] | None = None
    ) -> AsyncIterator[StreamEvent]:
        body = request_body(messages, model, params or {})
        try:
            async with self._client.stream(
                "POST",
                "/messages",
                json=body,
                headers={"Accept": "text/event-stream"},
                timeout=self.timeouts.httpx_stream(),
            ) as response:
                if response.status_code >= 400:
                    await response.aread()
                    yield Error(*_http_error(response))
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


# --- request ---------------------------------------------------------------------------


def request_body(messages: list[ChatMessage], model: str, params: dict[str, Any]) -> dict:
    system = "\n\n".join(text_of(m.get("content")) for m in messages if m.get("role") == "system")
    turns = [
        {"role": m["role"], "content": blocks(m.get("content"))}
        for m in messages
        if m.get("role") in ("user", "assistant")
    ]
    body: dict[str, Any] = {
        "model": model,
        "messages": turns,
        "max_tokens": params.get("max_tokens") or DEFAULT_MAX_TOKENS,
        "stream": True,
    }
    if system:
        body["system"] = system
    budget = params.get("thinking_budget")
    if budget:
        # The answer's own budget must be larger than the reasoning's.
        body["thinking"] = {"type": "enabled", "budget_tokens": budget}
        body["max_tokens"] = max(body["max_tokens"], budget + 1024)
    else:  # sampling settings are not accepted together with thinking
        for name in ("temperature", "top_p"):
            if params.get(name) is not None:
                body[name] = params[name]
    return body


def text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    return "\n".join(
        p.get("text", "") for p in content or [] if isinstance(p, dict) and p.get("type") == "text"
    )


def blocks(content: Any) -> list[dict[str, Any]]:
    """OpenAI-style content (a string or a list of parts) → Anthropic content blocks."""
    if isinstance(content, str):
        return [{"type": "text", "text": content}] if content else [{"type": "text", "text": " "}]
    result: list[dict[str, Any]] = []
    for part in content or []:
        if not isinstance(part, dict):
            continue
        kind = part.get("type")
        if kind == "text" and part.get("text"):
            result.append({"type": "text", "text": part["text"]})
        elif kind == "image_url":
            url = (part.get("image_url") or {}).get("url", "")
            header, _, data = url.partition(",")
            if header.startswith("data:") and ";base64" in header:
                media_type = header.removeprefix("data:").split(";", 1)[0]
                result.append(
                    {
                        "type": "image",
                        "source": {"type": "base64", "media_type": media_type, "data": data},
                    }
                )
        elif kind in ("input_audio", "video_url"):
            note = t("llm.unread_audio") if kind == "input_audio" else t("llm.unread_video")
            result.append({"type": "text", "text": note})
    return result or [{"type": "text", "text": " "}]


# --- answer ------------------------------------------------------------------------------


async def read_events(response: httpx.Response) -> AsyncIterator[StreamEvent]:
    """Turns Anthropic's server-sent events into Llamatch events."""
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    stop_reason: str | None = None
    async for line in response.aiter_lines():
        if not line.startswith("data:"):
            continue
        try:
            event = json.loads(line[len("data:") :].strip())
        except ValueError:
            yield Error("invalid", t("llm.invalid_anthropic"))
            return
        if not isinstance(event, dict):
            continue
        kind = event.get("type")
        if kind == "message_start":
            usage = (event.get("message") or {}).get("usage") or {}
            prompt_tokens = _int_or_none(usage.get("input_tokens"))
        elif kind == "content_block_delta":
            delta = event.get("delta") or {}
            if delta.get("type") == "text_delta" and delta.get("text"):
                yield ContentDelta(delta["text"])
            elif delta.get("type") == "thinking_delta" and delta.get("thinking"):
                yield ReasoningDelta(delta["thinking"])
        elif kind == "message_delta":
            stop_reason = (event.get("delta") or {}).get("stop_reason") or stop_reason
            usage = event.get("usage") or {}
            completion_tokens = _int_or_none(usage.get("output_tokens")) or completion_tokens
        elif kind == "message_stop":
            yield Usage(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=(prompt_tokens or 0) + (completion_tokens or 0)
                if prompt_tokens is not None or completion_tokens is not None
                else None,
            )
            yield Done(
                {"end_turn": "stop", "max_tokens": "length"}.get(stop_reason or "", stop_reason)
            )
            return
        elif kind == "error":
            error = event.get("error") or {}
            message = error.get("message") if isinstance(error, dict) else str(error)
            overloaded = isinstance(error, dict) and error.get("type") == "overloaded_error"
            yield Error(
                "server",
                t("llm.anthropic_overloaded")
                if overloaded
                else t("llm.model_error", message=message)[:400],
            )
            return
    yield Error("interrupted", t("llm.interrupted"))
