"""Fake Anthropic (Messages API) and Google (Gemini API) servers, mounted by fake_llm/app.py
under /anthropic/v1 and /gemini/v1beta: same answers as the OpenAI-compatible fake (echo,
#image…), in each API's own format, to test Llamatch without a key nor internet (step 30).

Keys accepted: "sk-ant-test" (Anthropic), "gemini-test-key" (Google)."""

import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

ANTHROPIC_KEY = "sk-ant-test"
GEMINI_KEY = "gemini-test-key"
ANTHROPIC_MODELS = ("claude-fake-haiku", "claude-fake-sonnet", "claude-overloaded")
GEMINI_MODELS = ("gemini-fake-flash", "gemini-fake-pro", "gemini-blocked")


def sse(data: dict[str, Any], event: str | None = None) -> str:
    head = f"event: {event}\n" if event else ""
    return f"{head}data: {json.dumps(data, ensure_ascii=False)}\n\n"


def words(text: str) -> list[str]:
    pieces = text.split(" ")
    return [p + (" " if i < len(pieces) - 1 else "") for i, p in enumerate(pieces)]


def add_routes(app: FastAPI, build_answer, count_tokens) -> None:
    # --- Anthropic ------------------------------------------------------------------------

    def anthropic_refusal(request: Request) -> JSONResponse | None:
        if request.headers.get("x-api-key") != ANTHROPIC_KEY:
            return JSONResponse(
                {
                    "type": "error",
                    "error": {"type": "authentication_error", "message": "invalid x-api-key"},
                },
                status_code=401,
            )
        if not request.headers.get("anthropic-version"):
            return JSONResponse(
                {
                    "type": "error",
                    "error": {"type": "invalid_request_error", "message": "anthropic-version"},
                },
                status_code=400,
            )
        return None

    @app.get("/anthropic/v1/models")
    def anthropic_models(request: Request):
        if (refused := anthropic_refusal(request)) is not None:
            return refused
        data = [
            {
                "type": "model",
                "id": m,
                "display_name": m,
                "created_at": "2026-01-01T00:00:00Z",
                "max_input_tokens": 200_000,
            }
            for m in ANTHROPIC_MODELS
        ]
        return {
            "data": data,
            "has_more": False,
            "first_id": data[0]["id"],
            "last_id": data[-1]["id"],
        }

    @app.post("/anthropic/v1/messages")
    async def anthropic_messages(request: Request):
        if (refused := anthropic_refusal(request)) is not None:
            return refused
        body = await request.json()
        if not body.get("max_tokens") or not isinstance(body.get("messages"), list):
            return JSONResponse(
                {
                    "type": "error",
                    "error": {"type": "invalid_request_error", "message": "max_tokens: required"},
                },
                status_code=400,
            )
        messages = [
            {"role": m["role"], "content": anthropic_parts(m.get("content"))}
            for m in body["messages"]
        ]
        answer = build_answer("fake-echo", messages)
        thinking = body.get("thinking") or {}
        reasoning = (
            answer.reasoning or f"Je réfléchis (budget : {thinking.get('budget_tokens')})."
            if thinking.get("type") == "enabled"
            else ""
        )
        prompt = sum(count_tokens(json.dumps(m, ensure_ascii=False)) for m in messages)
        overloaded = body.get("model") == "claude-overloaded"

        async def stream() -> AsyncIterator[str]:
            yield sse(
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_fake",
                        "role": "assistant",
                        "usage": {"input_tokens": prompt, "output_tokens": 1},
                    },
                },
                "message_start",
            )
            index = 0
            if reasoning:
                yield sse(
                    {
                        "type": "content_block_start",
                        "index": 0,
                        "content_block": {"type": "thinking", "thinking": ""},
                    },
                    "content_block_start",
                )
                for piece in words(reasoning):
                    yield sse(
                        {
                            "type": "content_block_delta",
                            "index": 0,
                            "delta": {"type": "thinking_delta", "thinking": piece},
                        },
                        "content_block_delta",
                    )
                yield sse(
                    {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {"type": "signature_delta", "signature": "fake"},
                    },
                    "content_block_delta",
                )
                yield sse({"type": "content_block_stop", "index": 0}, "content_block_stop")
                index = 1
            yield sse(
                {
                    "type": "content_block_start",
                    "index": index,
                    "content_block": {"type": "text", "text": ""},
                },
                "content_block_start",
            )
            yield ": ping\n\n"
            for piece in words(answer.content):
                yield sse(
                    {
                        "type": "content_block_delta",
                        "index": index,
                        "delta": {"type": "text_delta", "text": piece},
                    },
                    "content_block_delta",
                )
                if overloaded:
                    yield sse(
                        {
                            "type": "error",
                            "error": {"type": "overloaded_error", "message": "Overloaded"},
                        },
                        "error",
                    )
                    return
            yield sse({"type": "content_block_stop", "index": index}, "content_block_stop")
            yield sse(
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn"},
                    "usage": {"output_tokens": count_tokens(answer.content)},
                },
                "message_delta",
            )
            yield sse({"type": "message_stop"}, "message_stop")

        return StreamingResponse(stream(), media_type="text/event-stream")

    # --- Google Gemini --------------------------------------------------------------------

    def gemini_refusal(request: Request) -> JSONResponse | None:
        if request.headers.get("x-goog-api-key") != GEMINI_KEY:
            return JSONResponse(
                {
                    "error": {
                        "code": 400,
                        "message": "API key not valid. Please pass a valid API key.",
                        "status": "INVALID_ARGUMENT",
                    }
                },
                status_code=400,
            )
        return None

    @app.get("/gemini/v1beta/models")
    def gemini_models(request: Request):
        if (refused := gemini_refusal(request)) is not None:
            return refused
        models = [
            {
                "name": f"models/{m}",
                "displayName": m,
                "inputTokenLimit": 1_048_576,
                "supportedGenerationMethods": ["generateContent", "countTokens"],
            }
            for m in GEMINI_MODELS
        ]
        models.append(
            {"name": "models/text-embedding-fake", "supportedGenerationMethods": ["embedContent"]}
        )
        return {"models": models}

    @app.post("/gemini/v1beta/models/{target}")
    async def gemini_generate(target: str, request: Request):
        if (refused := gemini_refusal(request)) is not None:
            return refused
        model, _, method = target.partition(":")
        if method != "streamGenerateContent" or request.query_params.get("alt") != "sse":
            return JSONResponse({"error": {"code": 404, "message": "not found"}}, status_code=404)
        body = await request.json()
        messages = [
            {
                "role": "assistant" if c.get("role") == "model" else "user",
                "content": gemini_parts(c.get("parts")),
            }
            for c in body.get("contents") or []
        ]
        answer = build_answer("fake-echo", messages)
        thinking = (body.get("generationConfig") or {}).get("thinkingConfig") or {}
        reasoning = (
            answer.reasoning or f"Je réfléchis (budget : {thinking.get('thinkingBudget')})."
            if thinking.get("includeThoughts")
            else ""
        )
        prompt = sum(count_tokens(json.dumps(m, ensure_ascii=False)) for m in messages)

        async def stream() -> AsyncIterator[str]:
            if model == "gemini-blocked":
                yield sse({"promptFeedback": {"blockReason": "SAFETY"}})
                return
            if reasoning:
                yield sse(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "role": "model",
                                    "parts": [{"text": reasoning, "thought": True}],
                                }
                            }
                        ]
                    }
                )
            pieces = words(answer.content)
            for i, piece in enumerate(pieces):
                chunk: dict[str, Any] = {
                    "candidates": [{"content": {"role": "model", "parts": [{"text": piece}]}}]
                }
                if i == len(pieces) - 1:
                    chunk["candidates"][0]["finishReason"] = "STOP"
                    written = count_tokens(answer.content)
                    chunk["usageMetadata"] = {
                        "promptTokenCount": prompt,
                        "candidatesTokenCount": written,
                        "totalTokenCount": prompt + written,
                    }
                yield sse(chunk)

        return StreamingResponse(stream(), media_type="text/event-stream")


def anthropic_parts(content: Any) -> Any:
    """Anthropic blocks → OpenAI-style parts (so the shared scenarios understand them)."""
    if isinstance(content, str):
        return content
    parts = []
    for block in content or []:
        if block.get("type") == "text":
            parts.append({"type": "text", "text": block.get("text", "")})
        elif block.get("type") == "image":
            source = block.get("source") or {}
            url = f"data:{source.get('media_type')};base64,{source.get('data')}"
            parts.append({"type": "image_url", "image_url": {"url": url}})
    return parts


def gemini_parts(parts: Any) -> list[dict[str, Any]]:
    result = []
    for part in parts or []:
        if "text" in part:
            result.append({"type": "text", "text": part["text"]})
        elif "inlineData" in part:
            data = part["inlineData"]
            mime = data.get("mimeType", "")
            url = f"data:{mime};base64,{data.get('data')}"
            if mime.startswith("image/"):
                result.append({"type": "image_url", "image_url": {"url": url}})
            elif mime.startswith("video/"):
                result.append({"type": "video_url", "video_url": {"url": url}})
            elif mime.startswith("audio/"):
                fmt = "mp3" if "mp3" in mime or "mpeg" in mime else "wav"
                result.append(
                    {
                        "type": "input_audio",
                        "input_audio": {"data": data.get("data"), "format": fmt},
                    }
                )
    return result
