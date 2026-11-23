"""Reasoning level chosen in the composer (step 32d, developer's request)."""

import pytest

from llamatch.reasoning import apply_level
from tests.test_attachments import new_conversation
from tests.test_chat import add_provider, parse_sse
from tests.test_native_providers import ANTHROPIC, GOOGLE, add, sent


@pytest.mark.parametrize(
    ("level", "provider", "expected"),
    [
        ("auto", "openai_compatible", {"temperature": 0.5}),
        (None, "anthropic", {"temperature": 0.5}),
        (
            "off",
            "openai_compatible",
            {"temperature": 0.5, "chat_template_kwargs": {"enable_thinking": False}},
        ),
        (
            "high",
            "openai_compatible",
            {
                "temperature": 0.5,
                "chat_template_kwargs": {"enable_thinking": True},
                "reasoning_effort": "high",
            },
        ),
        ("off", "anthropic", {"temperature": 0.5, "thinking_budget": 0}),
        ("low", "anthropic", {"temperature": 0.5, "thinking_budget": 2048}),
        ("medium", "google", {"temperature": 0.5, "thinking_budget": 8192}),
        ("high", "google", {"temperature": 0.5, "thinking_budget": 24576}),
    ],
)
def test_each_level_for_each_provider(level, provider, expected):
    params = {"temperature": 0.5}
    assert apply_level(params, level, provider) == expected
    assert params == {"temperature": 0.5}  # the caller's dict is not changed


async def message(client, conversation, pid, text, model="fake-thinker", **extra):
    response = await client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": text, "provider_id": pid, "model": model, **extra},
    )
    assert response.status_code == 200, response.text
    return response


def last_request(app) -> dict:
    return app.state.model_catalog.transport.chat_requests[-1]


async def test_the_level_is_sent_and_kept_with_the_conversation(app, admin_client):
    pid = add_provider(app)
    conversation = await new_conversation(admin_client)

    response = await message(admin_client, conversation, pid, "Bonjour", reasoning_level="off")
    names = [n for n, _ in parse_sse(response.text)]
    assert "reasoning_delta" not in names
    assert last_request(app)["chat_template_kwargs"] == {"enable_thinking": False}
    detail = (await admin_client.get(f"/api/conversations/{conversation}")).json()
    assert detail["reasoning_level"] == "off"

    # Next message without the field: the conversation's level stays.
    await message(admin_client, conversation, pid, "Encore")
    assert last_request(app)["chat_template_kwargs"] == {"enable_thinking": False}

    response = await message(admin_client, conversation, pid, "Fort", reasoning_level="high")
    reasoning = "".join(d["text"] for n, d in parse_sse(response.text) if n == "reasoning_delta")
    assert reasoning.endswith("(effort : high)")
    assert last_request(app)["reasoning_effort"] == "high"

    # A regenerated answer uses the level it is given.
    answer_id = dict(parse_sse(response.text))["assistant_end"]["id"]
    regenerated = await admin_client.post(
        f"/api/messages/{answer_id}/regenerate",
        json={"provider_id": pid, "model": "fake-thinker", "reasoning_level": "low"},
    )
    assert regenerated.status_code == 200
    assert last_request(app)["reasoning_effort"] == "low"

    # Automatic: nothing is sent, and nothing is kept.
    await message(admin_client, conversation, pid, "Auto", reasoning_level="auto")
    request = last_request(app)
    assert "reasoning_effort" not in request and "chat_template_kwargs" not in request
    detail = (await admin_client.get(f"/api/conversations/{conversation}")).json()
    assert detail["reasoning_level"] is None


async def test_an_unknown_level_is_refused(app, admin_client):
    pid = add_provider(app)
    conversation = await new_conversation(admin_client)
    response = await admin_client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "x", "provider_id": pid, "model": "fake-echo", "reasoning_level": "max"},
    )
    assert response.status_code == 422


async def test_anthropic_and_google_get_a_budget(app, admin_client):
    claude = await add(admin_client, "Claude", ANTHROPIC)
    gemini = await add(admin_client, "Gemini", GOOGLE)
    conversation = await new_conversation(admin_client)

    await message(
        admin_client, conversation, claude, "x", model="claude-fake-sonnet", reasoning_level="low"
    )
    body = sent(app)["body"]
    assert body["thinking"] == {"type": "enabled", "budget_tokens": 2048}
    await message(
        admin_client, conversation, claude, "x", model="claude-fake-sonnet", reasoning_level="off"
    )
    assert "thinking" not in sent(app)["body"]

    await message(
        admin_client, conversation, gemini, "x", model="gemini-fake-flash", reasoning_level="off"
    )
    assert sent(app)["body"]["generationConfig"]["thinkingConfig"] == {"thinkingBudget": 0}
    await message(
        admin_client, conversation, gemini, "x", model="gemini-fake-flash", reasoning_level="high"
    )
    assert sent(app)["body"]["generationConfig"]["thinkingConfig"]["thinkingBudget"] == 24576
