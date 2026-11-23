"""Step 20: changing model during a conversation, last model remembered, default model."""

from sqlmodel import Session

from llamatch.models import ModelAccess, Provider
from tests.test_chat import add_provider, parse_sse


async def send(client, conversation_id, content, provider_id, model):
    response = await client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": content, "provider_id": provider_id, "model": model},
    )
    assert response.status_code == 200, response.text
    return parse_sse(response.text)


def text_of(events) -> str:
    return "".join(d["text"] for name, d in events if name == "content_delta")


async def test_new_model_receives_the_whole_history(app, user_client):
    first = add_provider(app, "Premier")
    second = add_provider(app, "Second")
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]

    await send(
        user_client, conversation, "Écris un haïku original sur le café", first, "fake-thinker"
    )
    events = await send(user_client, conversation, "#historique", second, "fake-echo")
    assert text_of(events) == (
        "Messages reçus : 3. Début du premier : « Écris un haïku original sur le café »"
    )

    # What the second model really received: the question, the first model's answer (without
    # its reasoning), and the new message.
    sent = app.state.model_catalog.transport.chat_requests[-1]
    assert sent["model"] == "fake-echo"
    assert [m["role"] for m in sent["messages"]] == ["user", "assistant", "user"]
    assert sent["messages"][0]["content"] == "Écris un haïku original sur le café"
    assert sent["messages"][1]["content"].startswith("Après réflexion")
    assert "<think>" not in sent["messages"][1]["content"]
    assert sent["messages"][2]["content"] == "#historique"


async def test_each_answer_keeps_its_model_and_provider_name(app, user_client):
    first = add_provider(app, "Premier")
    second = add_provider(app, "Second")
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    await send(user_client, conversation, "un", first, "fake-thinker")
    await send(user_client, conversation, "deux", second, "fake-echo")

    body = (await user_client.get(f"/api/conversations/{conversation}")).json()
    answers = [m for m in body["messages"] if m["role"] == "assistant"]
    assert [(a["model"], a["provider_name"]) for a in answers] == [
        ("fake-thinker", "Premier"),
        ("fake-echo", "Second"),
    ]
    assert [m["provider_name"] for m in body["messages"] if m["role"] == "user"] == [None, None]
    # The last model used is remembered on the conversation.
    assert (body["last_provider_id"], body["last_model"]) == (second, "fake-echo")


async def test_deleted_provider_keeps_the_model_name(app, user_client):
    pid = add_provider(app, "Éphémère")
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    await send(user_client, conversation, "salut", pid, "fake-echo")
    with Session(app.state.engine) as s:
        s.delete(s.get(Provider, pid))
        s.commit()
    body = (await user_client.get(f"/api/conversations/{conversation}")).json()
    answer = body["messages"][1]
    assert (answer["model"], answer["provider_id"], answer["provider_name"]) == (
        "fake-echo",
        None,
        None,
    )
    assert body["last_provider_id"] is None and body["last_model"] == "fake-echo"


async def test_new_conversation_has_no_last_model(user_client):
    body = (await user_client.post("/api/conversations", json={})).json()
    assert body["last_provider_id"] is None and body["last_model"] is None


# --- default model (machine setting) ---------------------------------------------


async def test_default_model_is_set_by_an_admin_and_read_by_everyone(
    app, admin_client, user_client
):
    pid = add_provider(app)
    assert (await user_client.get("/api/models/default")).json() is None
    assert (await admin_client.get("/api/admin/default-model")).json() == {
        "provider_id": None,
        "model_id": None,
    }

    response = await admin_client.put(
        "/api/admin/default-model", json={"provider_id": pid, "model_id": "fake-thinker"}
    )
    assert response.json() == {"provider_id": pid, "model_id": "fake-thinker"}
    assert (await user_client.get("/api/models/default")).json() == {
        "provider_id": pid,
        "model_id": "fake-thinker",
    }
    audit = (await admin_client.get("/api/admin/audit")).json()
    assert audit[0]["action"] == "settings.default_model_changed"

    cleared = await admin_client.put("/api/admin/default-model", json={})
    assert cleared.json() == {"provider_id": None, "model_id": None}
    assert (await user_client.get("/api/models/default")).json() is None


async def test_default_model_hidden_from_users_who_cannot_use_it(app, admin_client, user_client):
    pid = add_provider(app)
    await admin_client.put(
        "/api/admin/default-model", json={"provider_id": pid, "model_id": "fake-thinker"}
    )
    with Session(app.state.engine) as s:
        s.add(ModelAccess(provider_id=pid, model_id="fake-thinker", visibility="admins"))
        s.commit()
    assert (await user_client.get("/api/models/default")).json() is None
    assert (await admin_client.get("/api/models/default")).json()["model_id"] == "fake-thinker"

    # A disabled provider is not offered either.
    with Session(app.state.engine) as s:
        provider = s.get(Provider, pid)
        provider.enabled = False
        s.add(provider)
        s.commit()
    assert (await admin_client.get("/api/models/default")).json() is None


async def test_default_model_refuses_an_unknown_provider(admin_client, user_client):
    response = await admin_client.put(
        "/api/admin/default-model", json={"provider_id": 999, "model_id": "x"}
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Fournisseur introuvable."
    forbidden = await user_client.put(
        "/api/admin/default-model", json={"provider_id": 1, "model_id": "x"}
    )
    assert forbidden.status_code == 403
