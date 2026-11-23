"""Step 30: Anthropic (Messages API) and Google (Gemini API) providers, against the fake
servers of fake_llm/native.py (never the real APIs: rule 5)."""

import json

import pytest

from llamatch.llm import anthropic, google
from llamatch.llm.base import ContentDelta, Done, Error, ReasoningDelta, Usage
from tests.test_attachments import PNG, b64, new_conversation, send, upload
from tests.test_chat import parse_sse
from tests.test_transcription import answer_text

ANTHROPIC = {
    "type": "anthropic",
    "base_url": "http://fake-llm/anthropic/v1",
    "api_key": "sk-ant-test",
}
GOOGLE = {
    "type": "google",
    "base_url": "http://fake-llm/gemini/v1beta",
    "api_key": "gemini-test-key",
}


async def add(admin_client, name, provider) -> int:
    response = await admin_client.post("/api/admin/providers", json={"name": name, **provider})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def sent(app) -> dict:
    return app.state.model_catalog.transport.native_requests[-1]


# --- conversion of the history ------------------------------------------------------------------

HISTORY = [
    {"role": "system", "content": "Tu es un pirate."},
    {"role": "user", "content": "Bonjour"},
    {"role": "assistant", "content": "Arr !"},
    {
        "role": "user",
        "content": [
            {"type": "text", "text": "Et ça ?"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,QUJD"}},
            {"type": "input_audio", "input_audio": {"data": "U09O", "format": "wav"}},
            {"type": "video_url", "video_url": {"url": "data:video/mp4;base64,VklE"}},
        ],
    },
]


def test_anthropic_request():
    body = anthropic.request_body(HISTORY, "claude-x", {"temperature": 0.5, "max_tokens": 300})
    assert body["system"] == "Tu es un pirate."
    assert body["max_tokens"] == 300 and body["temperature"] == 0.5 and body["stream"] is True
    assert [m["role"] for m in body["messages"]] == ["user", "assistant", "user"]
    assert body["messages"][0]["content"] == [{"type": "text", "text": "Bonjour"}]
    assert body["messages"][2]["content"] == [
        {"type": "text", "text": "Et ça ?"},
        {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "QUJD"}},
        {"type": "text", "text": "[un enregistrement audio joint, que ce modèle ne lit pas]"},
        {"type": "text", "text": "[une vidéo jointe, que ce modèle ne lit pas]"},
    ]
    assert "thinking" not in body


def test_anthropic_thinking_and_required_max_tokens():
    body = anthropic.request_body(
        HISTORY[1:2], "claude-x", {"thinking_budget": 2048, "temperature": 0.5}
    )
    assert body["thinking"] == {"type": "enabled", "budget_tokens": 2048}
    assert body["max_tokens"] == anthropic.DEFAULT_MAX_TOKENS
    assert "temperature" not in body  # not accepted together with thinking
    body = anthropic.request_body(
        HISTORY[1:2], "claude-x", {"thinking_budget": 9000, "max_tokens": 1000}
    )
    assert body["max_tokens"] == 9000 + 1024  # larger than the reasoning budget
    assert "system" not in body


def test_google_request():
    body = google.request_body(
        HISTORY, {"temperature": 0.5, "top_p": 0.9, "max_tokens": 300, "thinking_budget": 1024}
    )
    assert body["systemInstruction"] == {"parts": [{"text": "Tu es un pirate."}]}
    assert [c["role"] for c in body["contents"]] == ["user", "model", "user"]
    assert body["contents"][2]["parts"] == [
        {"text": "Et ça ?"},
        {"inlineData": {"mimeType": "image/png", "data": "QUJD"}},
        {"inlineData": {"mimeType": "audio/wav", "data": "U09O"}},
        {"inlineData": {"mimeType": "video/mp4", "data": "VklE"}},
    ]
    assert body["generationConfig"] == {
        "temperature": 0.5,
        "topP": 0.9,
        "maxOutputTokens": 300,
        "thinkingConfig": {"thinkingBudget": 1024, "includeThoughts": True},
    }
    assert "generationConfig" not in google.request_body(HISTORY[1:2], {})


# --- providers, models, connection test ------------------------------------------------------


@pytest.mark.parametrize(
    ("provider", "models", "context", "vision"),
    [
        (
            ANTHROPIC,
            ["claude-fake-haiku", "claude-fake-sonnet", "claude-overloaded"],
            200_000,
            True,
        ),
        (GOOGLE, ["gemini-blocked", "gemini-fake-flash", "gemini-fake-pro"], 1_048_576, True),
    ],
)
async def test_connection_and_models(app, admin_client, provider, models, context, vision):
    pid = await add(admin_client, "Natif", provider)
    assert (await admin_client.get(f"/api/admin/providers/{pid}")).json()["type"] == provider[
        "type"
    ]
    test = (await admin_client.post(f"/api/admin/providers/{pid}/test")).json()
    assert test["ok"] is True and test["model_count"] == len(models)
    listed = [m for m in (await admin_client.get("/api/models")).json() if m["provider_id"] == pid]
    assert [m["model_id"] for m in listed] == models  # the embedding model is left out
    assert listed[0]["context_length"] == context and listed[0]["supports_vision"] is vision


@pytest.mark.parametrize("provider", [ANTHROPIC, GOOGLE])
async def test_a_wrong_key_is_explained(app, admin_client, provider):
    pid = await add(admin_client, "Natif", {**provider, "api_key": "mauvaise"})
    test = (await admin_client.post(f"/api/admin/providers/{pid}/test")).json()
    assert test["ok"] is False
    assert test["error"].startswith("Clé API refusée.")


async def test_the_key_never_leaves_its_header(app, admin_client):
    pid = await add(admin_client, "Gemini", GOOGLE)
    conversation = await new_conversation(admin_client)
    await send(admin_client, conversation, "Salut", pid, model="gemini-fake-flash")
    request = sent(app)
    assert request["headers"]["x-goog-api-key"] == "gemini-test-key"
    assert "gemini-test-key" not in request["path"]


# --- chatting ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("provider", "model"), [(ANTHROPIC, "claude-fake-sonnet"), (GOOGLE, "gemini-fake-flash")]
)
async def test_a_conversation_streams_like_any_other(app, admin_client, provider, model):
    pid = await add(admin_client, "Natif", provider)
    await admin_client.put(
        "/api/admin/model-settings",
        json={
            "provider_id": pid,
            "model_id": model,
            "system_prompt": "Sois bref.",
            "temperature": 0.3,
        },
    )
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "Bonjour le lama", pid, model=model)
    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    assert answer_text(response) == "Écho : Bonjour le lama"
    end = dict(events)["assistant_end"]
    assert end["status"] == "complete" and end["metadata"]["prompt_tokens"] > 0
    assert end["metadata"]["finish_reason"] == "stop"
    body = sent(app)["body"]
    if provider is ANTHROPIC:
        assert body["system"] == "Sois bref." and body["temperature"] == 0.3
    else:
        assert body["systemInstruction"]["parts"][0]["text"] == "Sois bref."
        assert body["generationConfig"]["temperature"] == 0.3
    # The answer is in the history sent with the next question.
    await send(admin_client, conversation, "Et ensuite ?", pid, model=model)
    body = sent(app)["body"]
    turns = body.get("messages") or body.get("contents")
    assert len(turns) == 3 and turns[1]["role"] in ("assistant", "model")


@pytest.mark.parametrize(
    ("provider", "model"), [(ANTHROPIC, "claude-fake-sonnet"), (GOOGLE, "gemini-fake-flash")]
)
async def test_reasoning_when_a_budget_is_set(app, admin_client, provider, model):
    pid = await add(admin_client, "Natif", provider)
    response = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": model, "thinking_budget": 2048},
    )
    assert response.json()["thinking_budget"] == 2048
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "Pourquoi ?", pid, model=model)
    events = parse_sse(response.text)
    reasoning = "".join(d["text"] for n, d in events if n == "reasoning_delta")
    assert reasoning == "Je réfléchis (budget : 2048)."
    assert answer_text(response) == "Écho : Pourquoi ?"


async def test_images_reach_both_apis(app, admin_client):
    for provider, model in ((ANTHROPIC, "claude-fake-haiku"), (GOOGLE, "gemini-fake-flash")):
        pid = await add(admin_client, provider["type"], provider)
        image = (await upload(admin_client, PNG)).json()["id"]
        conversation = await new_conversation(admin_client)
        response = await send(admin_client, conversation, "#image", pid, [image], model=model)
        assert answer_text(response) == "Images reçues : 1 (image/png)."
        stored = (await admin_client.get(f"/api/attachments/{image}")).content
        assert b64(stored) in str(sent(app)["body"])


async def test_provider_errors_are_explained(app, admin_client):
    claude = await add(admin_client, "Claude", ANTHROPIC)
    conversation = await new_conversation(admin_client)
    response = await send(
        admin_client, conversation, "Bonjour toi", claude, model="claude-overloaded"
    )
    events = dict(parse_sse(response.text))
    assert events["error"]["message"] == "Anthropic est surchargé, réessaie dans un moment."
    assert events["assistant_end"]["status"] == "error"

    gemini = await add(admin_client, "Gemini", GOOGLE)
    response = await send(admin_client, conversation, "Bonjour", gemini, model="gemini-blocked")
    events = dict(parse_sse(response.text))
    assert events["error"]["message"] == "Google a bloqué la demande (filtre de sécurité : SAFETY)."


async def test_stream_events_are_read_like_openai_ones():
    """The raw events of each API become the same Llamatch events."""
    import httpx

    def response(lines: list[str]) -> httpx.Response:
        return httpx.Response(200, content="\n".join(lines).encode())

    claude = [
        e
        async for e in anthropic.read_events(
            response(
                [
                    "data: "
                    + json.dumps(
                        {"type": "message_start", "message": {"usage": {"input_tokens": 12}}}
                    ),
                    "data: "
                    + json.dumps(
                        {
                            "type": "content_block_delta",
                            "delta": {"type": "thinking_delta", "thinking": "Hmm"},
                        }
                    ),
                    "data: "
                    + json.dumps(
                        {
                            "type": "content_block_delta",
                            "delta": {"type": "text_delta", "text": "Oui"},
                        }
                    ),
                    "data: "
                    + json.dumps(
                        {
                            "type": "message_delta",
                            "delta": {"stop_reason": "max_tokens"},
                            "usage": {"output_tokens": 3},
                        }
                    ),
                    "data: " + json.dumps({"type": "message_stop"}),
                ]
            )
        )
    ]
    assert claude == [ReasoningDelta("Hmm"), ContentDelta("Oui"), Usage(12, 3, 15), Done("length")]
    cut = [e async for e in anthropic.read_events(response(['data: {"type":"ping"}']))]
    assert isinstance(cut[-1], Error) and cut[-1].kind == "interrupted"

    gemini = [
        e
        async for e in google.read_events(
            response(
                [
                    "data: "
                    + json.dumps(
                        {"candidates": [{"content": {"parts": [{"text": "Hmm", "thought": True}]}}]}
                    ),
                    "data: "
                    + json.dumps(
                        {
                            "candidates": [
                                {"content": {"parts": [{"text": "Oui"}]}, "finishReason": "STOP"}
                            ],
                            "usageMetadata": {
                                "promptTokenCount": 5,
                                "candidatesTokenCount": 2,
                                "thoughtsTokenCount": 4,
                                "totalTokenCount": 11,
                            },
                        }
                    ),
                ]
            )
        )
    ]
    assert gemini == [ReasoningDelta("Hmm"), ContentDelta("Oui"), Usage(5, 6, 11), Done("stop")]
    stopped = [
        e
        async for e in google.read_events(
            response(
                ['data: {"candidates":[{"content":{"parts":[]},"finishReason":"RECITATION"}]}']
            )
        )
    ]
    assert stopped == [Error("http", "Google a interrompu la réponse (raison : RECITATION).")]


async def test_video_cost_is_only_for_openai_compatible_servers(app, admin_client):
    pid = await add(admin_client, "Gemini", GOOGLE)
    response = await admin_client.post(
        "/api/admin/model-settings/video-cost",
        json={"provider_id": pid, "model_id": "gemini-fake-flash"},
    )
    assert response.status_code == 422
    assert "compatibles OpenAI" in response.json()["detail"]
