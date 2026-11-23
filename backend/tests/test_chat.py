"""Step 14: sending a message and streaming the answer (server-sent events)."""

import json
import time

import pytest
from httpx import AsyncClient
from sqlmodel import Session, select

from llamatch import chat
from llamatch.models import Conversation, Message, ModelAccess, Provider
from tests.conftest import RoutingTransport, StreamingASGITransport, log_in
from tests.test_conversations import by_public_id


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.strip().split("\n\n"):
        if all(line.startswith(":") for line in block.splitlines()):
            continue  # comment (keep-alive while a tool waits for approval, step 32b)
        lines = dict(line.split(": ", 1) for line in block.splitlines())
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def add_provider(app, name="Faux", base_url="http://fake-llm/v1", enabled=True) -> int:
    with Session(app.state.engine) as s:
        provider = Provider(name=name, base_url=base_url, enabled=enabled)
        s.add(provider)
        s.commit()
        return provider.id


def message(app, message_id: int) -> Message:
    with Session(app.state.engine) as s:
        return s.get(Message, message_id)


def conversation(app, conversation_id: str) -> Conversation:
    """By the public id the API gives (step 33a)."""
    with Session(app.state.engine) as s:
        return by_public_id(s, conversation_id)


def all_messages(app) -> list[Message]:
    with Session(app.state.engine) as s:
        return list(s.exec(select(Message).order_by(Message.id)))


@pytest.fixture
async def alice(app):
    """Alice, logged in through a transport that really streams the responses."""
    async with AsyncClient(transport=StreamingASGITransport(app), base_url="http://test") as c:
        yield await log_in(c, app, "alice", "user")


@pytest.fixture
def provider_id(app) -> int:
    return add_provider(app)


@pytest.fixture
async def conversation_id(alice) -> str:
    return (await alice.post("/api/conversations", json={"title": "Essai"})).json()["id"]


async def send(client, conversation_id, content, provider_id, model="fake-echo", **extra):
    body = {"content": content, "provider_id": provider_id, "model": model, **extra}
    response = await client.post(f"/api/conversations/{conversation_id}/messages", json=body)
    return response


async def chat_events(client, conversation_id, content, provider_id, **kw):
    response = await send(client, conversation_id, content, provider_id, **kw)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    return parse_sse(response.text)


def text_of(events, kind="content_delta") -> str:
    return "".join(data["text"] for name, data in events if name == kind)


# --- complete answers ----------------------------------------------------------


async def test_full_echo_flow(app, alice, conversation_id, provider_id):
    events = await chat_events(alice, conversation_id, "salut tout le monde", provider_id)
    names = [name for name, _ in events]
    assert names[:2] == ["user_message", "assistant_start"]
    assert names[-1] == "assistant_end"
    assert set(names[2:-1]) == {"content_delta"} and len(names[2:-1]) > 1
    assert text_of(events) == "Écho : salut tout le monde"

    user_id = events[0][1]["id"]
    start = events[1][1]
    assert start["parent_id"] == user_id
    assert (start["provider_id"], start["model"]) == (provider_id, "fake-echo")
    end = events[-1][1]
    assert end["id"] == start["id"] and end["status"] == "complete"
    assert end["metadata"]["completion_tokens"] > 0
    assert end["metadata"]["finish_reason"] == "stop"
    assert "duration_ms" in end["metadata"] and "first_token_ms" in end["metadata"]

    saved_user = message(app, user_id)
    assert (saved_user.role, saved_user.content, saved_user.parent_id) == (
        "user",
        "salut tout le monde",
        None,
    )
    saved = message(app, start["id"])
    assert saved.role == "assistant" and saved.status == "complete"
    assert saved.content == "Écho : salut tout le monde"
    assert saved.model == "fake-echo" and saved.provider_id == provider_id
    assert saved.meta == end["metadata"]
    assert conversation(app, conversation_id).current_leaf_id == start["id"]

    body = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert [m["content"] for m in body["messages"]] == [
        "salut tout le monde",
        "Écho : salut tout le monde",
    ]


async def test_next_message_follows_the_branch_and_sends_history(
    app, alice, conversation_id, provider_id
):
    first = await chat_events(alice, conversation_id, "Bonjour Llamatch", provider_id)
    second = await chat_events(alice, conversation_id, "#historique", provider_id)
    assert second[0][1]["parent_id"] == first[1][1]["id"]
    # user, assistant, user: the whole branch reaches the model.
    assert text_of(second) == "Messages reçus : 3. Début du premier : « Bonjour Llamatch »"


async def test_reasoning_is_streamed_and_saved(app, alice, conversation_id, provider_id):
    events = await chat_events(alice, conversation_id, "2+2 ?", provider_id, model="fake-thinker")
    names = [name for name, _ in events]
    assert names.index("reasoning_delta") < names.index("content_delta")
    saved = message(app, events[1][1]["id"])
    assert saved.reasoning == "L'utilisateur a écrit « 2+2 ? ». Je réfléchis étape par étape."
    assert saved.content == "Après réflexion, voici ma réponse à « 2+2 ? »."


async def test_explicit_null_parent_starts_a_new_first_message(alice, conversation_id, provider_id):
    await chat_events(alice, conversation_id, "première version", provider_id)
    await chat_events(alice, conversation_id, "seconde version", provider_id, parent_id=None)
    body = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    first = body["messages"][0]
    assert first["content"] == "seconde version" and first["parent_id"] is None
    assert (first["sibling_position"], first["sibling_count"]) == (2, 2)


# --- errors --------------------------------------------------------------------


async def test_llm_error_is_saved_with_explanation(app, alice, conversation_id, provider_id):
    events = await chat_events(alice, conversation_id, "#erreur500", provider_id)
    assert [name for name, _ in events] == [
        "user_message",
        "assistant_start",
        "error",
        "assistant_end",
    ]
    error = events[2][1]
    assert error["kind"] == "server"
    assert "erreur (code 500)" in error["message"]
    assert events[3][1]["status"] == "error"
    saved = message(app, events[1][1]["id"])
    assert saved.status == "error" and saved.content == ""
    assert saved.meta["error"] == error["message"]

    # The failed answer is not sent back to the model.
    retry = await chat_events(alice, conversation_id, "#historique", provider_id)
    assert text_of(retry).startswith("Messages reçus : 2.")


async def test_unreachable_provider(app, alice, conversation_id):
    pid = add_provider(app, "Éteint", "http://unreachable/v1")
    events = await chat_events(alice, conversation_id, "allô ?", pid)
    assert events[2] == (
        "error",
        {"kind": "unreachable", "message": "Le serveur ne répond pas à cette adresse."},
    )
    assert message(app, events[1][1]["id"]).status == "error"


async def test_lost_llm_connection_keeps_partial_text(app, alice, conversation_id, provider_id):
    events = await chat_events(alice, conversation_id, "#coupure", provider_id)
    saved = message(app, events[1][1]["id"])
    assert saved.status == "error"
    assert saved.content == "Cette réponse va être coupée en plein milieu de la"
    assert saved.meta["error_kind"] == "interrupted"


# --- the browser disconnects (stop button) -------------------------------------


async def test_disconnect_interrupts_and_keeps_partial_text(
    app, alice, conversation_id, provider_id, monkeypatch
):
    from fake_llm.app import FakeSettings

    app.state.model_catalog.transport = RoutingTransport(
        FakeSettings(chunk_delay=0, slow_interval=0.02, slow_duration=10)
    )
    monkeypatch.setattr(chat, "SAVE_EVERY", 0)  # save at every piece
    url = f"/api/conversations/{conversation_id}/messages"
    body = {"content": "raconte", "provider_id": provider_id, "model": "fake-slow"}
    received = ""
    start = time.monotonic()
    async with alice.stream("POST", url, json=body) as response:
        assert response.status_code == 200
        async for chunk in response.aiter_text():
            received += chunk
            if received.count("event: content_delta") >= 3:
                break
        assistant_id = parse_sse(received.rsplit("\n\n", 1)[0])[1][1]["id"]
        during = message(app, assistant_id)
        assert during.status == "streaming"
        assert during.content.startswith("morceau 1 ")
    # Leaving the block closes the connection, like the stop button.
    assert time.monotonic() - start < 3, "the 10-second answer was stopped"

    saved = message(app, assistant_id)
    assert saved.status == "interrupted"
    assert saved.content.startswith("morceau 1 morceau 2 morceau 3")
    assert "duration_ms" in saved.meta
    assert conversation(app, conversation_id).current_leaf_id == assistant_id


# --- validation, access and isolation ------------------------------------------


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"content": "   "}, "Le message est vide."),
        ({"content": "x" * 100_001}, "Le message est trop long"),
        ({"model": " "}, "Identifiant de modèle invalide."),
    ],
)
async def test_invalid_payload(app, alice, conversation_id, provider_id, body, detail):
    payload = {"content": "ok", "provider_id": provider_id, "model": "fake-echo", **body}
    response = await alice.post(f"/api/conversations/{conversation_id}/messages", json=payload)
    assert response.status_code == 422
    assert detail in response.json()["detail"][0]["msg"]
    assert all_messages(app) == []


async def test_refusals_create_no_message(app, alice, conversation_id, provider_id):
    disabled = add_provider(app, "Coupé", enabled=False)
    with Session(app.state.engine) as s:
        s.add(ModelAccess(provider_id=provider_id, model_id="fake-thinker", visibility="admins"))
        s.commit()
    cases = [
        (await send(alice, conversation_id, "a", 9999), 422, "Fournisseur introuvable"),
        (await send(alice, conversation_id, "a", disabled), 422, "Fournisseur introuvable"),
        (
            await send(alice, conversation_id, "a", provider_id, model="fake-thinker"),
            403,
            "Tu n'as pas accès à ce modèle.",
        ),
        (
            await send(alice, conversation_id, "a", provider_id, parent_id=123456),
            422,
            "Ce message n'appartient pas à cette conversation.",
        ),
        (await send(alice, 987654, "a", provider_id), 404, "Conversation introuvable."),
    ]
    for response, code, detail in cases:
        assert response.status_code == code, response.text
        assert response.json()["detail"].startswith(detail)
    assert all_messages(app) == []


async def test_isolation_cannot_write_in_another_users_conversation(
    app, alice, admin_client, provider_id
):
    admins = (await admin_client.post("/api/conversations", json={"title": "Admin"})).json()
    response = await send(alice, admins["id"], "intrus", provider_id)
    assert response.status_code == 404
    assert response.json()["detail"] == "Conversation introuvable."

    # Nor reuse a message of another user's conversation as parent.
    events = await chat_events(admin_client, admins["id"], "à moi", provider_id)
    mine = (await alice.post("/api/conversations", json={})).json()
    response = await send(alice, mine["id"], "x", provider_id, parent_id=events[1][1]["id"])
    assert response.status_code == 422
    assert len(all_messages(app)) == 2  # only the admin's question and answer
