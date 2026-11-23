"""Step 22: reasoning kept apart from the answer, its duration, and the history sent back."""

import pytest

from fake_llm.app import FakeSettings
from tests.conftest import RoutingTransport
from tests.test_chat import add_provider, message, parse_sse

THINKING = "L'utilisateur a écrit « bonjour ». Je réfléchis étape par étape."
ANSWER = "Après réflexion, voici ma réponse à « bonjour »."


async def send(client, conversation_id, content, provider_id, model="fake-thinker"):
    response = await client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": content, "provider_id": provider_id, "model": model},
    )
    assert response.status_code == 200, response.text
    return parse_sse(response.text)


# "none": reasoning inside <think> tags in the text; "deepseek": separate reasoning_content
# field (like llama-server started with --reasoning-format deepseek).
@pytest.mark.parametrize("server_format", ["none", "deepseek"])
async def test_reasoning_and_answer_are_saved_apart_with_a_duration(
    app, user_client, server_format
):
    # A little time between pieces, so the reasoning duration is measurable.
    app.state.model_catalog.transport = RoutingTransport(
        FakeSettings(chunk_delay=0.01, reasoning_format=server_format)
    )
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={"title": "Essai"})).json()[
        "id"
    ]
    events = await send(user_client, conversation, "bonjour", pid)

    reasoning = "".join(d["text"] for n, d in events if n == "reasoning_delta")
    content = "".join(d["text"] for n, d in events if n == "content_delta")
    assert (reasoning, content) == (THINKING, ANSWER)
    meta = events[-1][1]["metadata"]
    assert meta["reasoning_ms"] > 0
    assert meta["reasoning_ms"] <= meta["duration_ms"]
    saved = message(app, events[1][1]["id"])
    assert (saved.reasoning, saved.content) == (THINKING, ANSWER)
    assert saved.meta["reasoning_ms"] == meta["reasoning_ms"]


async def test_no_reasoning_duration_without_reasoning(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={"title": "Essai"})).json()[
        "id"
    ]
    events = await send(user_client, conversation, "salut", pid, "fake-echo")
    assert "reasoning_ms" not in events[-1][1]["metadata"]


async def test_reasoning_is_not_sent_back_to_the_model(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={"title": "Essai"})).json()[
        "id"
    ]
    await send(user_client, conversation, "bonjour", pid)
    await send(user_client, conversation, "et ensuite ?", pid)
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert sent[1] == {"role": "assistant", "content": ANSWER}
    assert all("réfléchis" not in m["content"] for m in sent)


async def test_reasoning_can_be_sent_back_when_the_model_settings_ask(app, admin_client):
    pid = add_provider(app)
    saved = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-thinker", "include_reasoning": True},
    )
    assert saved.json()["include_reasoning"] is True
    conversation = (await admin_client.post("/api/conversations", json={"title": "Essai"})).json()[
        "id"
    ]
    await send(admin_client, conversation, "bonjour", pid)
    await send(admin_client, conversation, "et ensuite ?", pid)
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert sent[1] == {
        "role": "assistant",
        "content": f"<think>\n{THINKING}\n</think>\n\n{ANSWER}",
    }

    # Switched off again: stored as "not set".
    off = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-thinker", "include_reasoning": False},
    )
    assert off.json()["include_reasoning"] is None
