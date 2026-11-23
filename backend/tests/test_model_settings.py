"""Step 21: generation settings per model (defaults by admins, personal overrides)."""

from sqlmodel import Session, select

from llamatch.model_settings import EffectiveSettings, estimate_tokens, prepare_request
from llamatch.models import ModelAccess, User, UserModelSettings
from tests.test_chat import add_provider, parse_sse

URL = "/api/admin/model-settings"


async def send(app, client, conversation_id, content, provider_id, model="fake-echo"):
    response = await client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": content, "provider_id": provider_id, "model": model},
    )
    assert response.status_code == 200, response.text
    return parse_sse(response.text), app.state.model_catalog.transport.chat_requests[-1]


async def new_conversation(client) -> str:
    return (await client.post("/api/conversations", json={"title": "Essai"})).json()["id"]


# --- what is sent to the model ------------------------------------------------------


async def test_set_parameters_are_sent_and_empty_ones_are_not(app, admin_client):
    pid = add_provider(app)
    conversation = await new_conversation(admin_client)
    _, sent = await send(app, admin_client, conversation, "un", pid)
    assert not {"temperature", "top_p", "max_tokens"} & sent.keys()

    response = await admin_client.put(
        URL,
        json={
            "provider_id": pid,
            "model_id": "fake-echo",
            "temperature": 0.3,
            "top_p": 0.9,
            "max_tokens": 128,
        },
    )
    assert response.status_code == 200, response.text
    _, sent = await send(app, admin_client, conversation, "deux", pid)
    assert (sent["temperature"], sent["top_p"], sent["max_tokens"]) == (0.3, 0.9, 128)

    # Another model of the same provider is not affected.
    _, sent = await send(app, admin_client, conversation, "trois", pid, "fake-thinker")
    assert "temperature" not in sent


async def test_system_prompt_goes_first_and_is_not_stored(app, admin_client):
    pid = add_provider(app)
    await admin_client.put(
        URL,
        json={
            "provider_id": pid,
            "model_id": "fake-echo",
            "system_prompt": "  Tu réponds toujours comme un pirate.  ",
        },
    )
    conversation = await new_conversation(admin_client)
    await send(app, admin_client, conversation, "Bonjour", pid)
    _, sent = await send(app, admin_client, conversation, "#historique", pid)
    assert sent["messages"][0] == {
        "role": "system",
        "content": "Tu réponds toujours comme un pirate.",
    }
    assert [m["role"] for m in sent["messages"]] == ["system", "user", "assistant", "user"]
    body = (await admin_client.get(f"/api/conversations/{conversation}")).json()
    assert [m["role"] for m in body["messages"]] == ["user", "assistant", "user", "assistant"]


async def test_personal_settings_win_and_stay_personal(
    app, admin_client, user_client, other_user_client
):
    pid = add_provider(app)
    await admin_client.put(
        URL,
        json={
            "provider_id": pid,
            "model_id": "fake-echo",
            "temperature": 0.2,
            "system_prompt": "Défaut.",
        },
    )
    mine = await user_client.put(
        "/api/model-settings",
        json={
            "provider_id": pid,
            "model_id": "fake-echo",
            "temperature": 1.2,
            "system_prompt": "Sois bref.",
        },
    )
    assert mine.status_code == 200, mine.text
    assert mine.json()["mine"] == {
        "temperature": 1.2,
        "system_prompt": "Sois bref.",
        "excluded_tools": None,
    }
    assert mine.json()["defaults"]["temperature"] == 0.2

    _, sent = await send(app, user_client, await new_conversation(user_client), "a", pid)
    assert sent["temperature"] == 1.2
    assert sent["messages"][0]["content"] == "Sois bref."

    # Isolation: Bob neither sees nor gets Alice's settings.
    bob = await other_user_client.get(
        "/api/model-settings", params={"provider_id": pid, "model_id": "fake-echo"}
    )
    assert bob.json()["mine"] == {
        "temperature": None,
        "system_prompt": None,
        "excluded_tools": None,
    }
    _, sent = await send(
        app, other_user_client, await new_conversation(other_user_client), "b", pid
    )
    assert sent["temperature"] == 0.2
    assert sent["messages"][0]["content"] == "Défaut."

    # Emptying both values removes the personal settings.
    cleared = await user_client.put(
        "/api/model-settings",
        json={
            "provider_id": pid,
            "model_id": "fake-echo",
            "temperature": None,
            "system_prompt": "   ",
        },
    )
    assert cleared.json()["mine"] == {
        "temperature": None,
        "system_prompt": None,
        "excluded_tools": None,
    }
    with Session(app.state.engine) as s:
        assert s.exec(select(UserModelSettings)).all() == []


async def test_personal_settings_are_deleted_with_the_account(app, admin_client, user_client):
    pid = add_provider(app)
    await user_client.put(
        "/api/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "temperature": 1},
    )
    with Session(app.state.engine) as s:
        alice = s.exec(select(User).where(User.username == "alice")).one()
    assert (await admin_client.delete(f"/api/admin/users/{alice.public_id}")).status_code == 204
    with Session(app.state.engine) as s:
        assert s.exec(select(UserModelSettings)).all() == []


async def test_settings_of_a_model_the_user_cannot_use(app, user_client):
    pid = add_provider(app)
    with Session(app.state.engine) as s:
        s.add(ModelAccess(provider_id=pid, model_id="fake-thinker", visibility="admins"))
        s.commit()
    params = {"provider_id": pid, "model_id": "fake-thinker"}
    read = await user_client.get("/api/model-settings", params=params)
    assert read.status_code == 403
    assert read.json()["detail"] == "Tu n'as pas accès à ce modèle."
    write = await user_client.put("/api/model-settings", json={**params, "temperature": 1})
    assert write.status_code == 403


# --- administration ------------------------------------------------------------------


async def test_admin_lists_saves_and_clears_defaults(app, admin_client):
    pid = add_provider(app)
    assert (await admin_client.get(URL)).json() == []
    await admin_client.put(
        URL, json={"provider_id": pid, "model_id": "fake-echo", "max_context": 4096}
    )
    listed = (await admin_client.get(URL)).json()
    assert listed == [
        {
            "provider_id": pid,
            "model_id": "fake-echo",
            "temperature": None,
            "top_p": None,
            "max_context": 4096,
            "max_tokens": None,
            "system_prompt": None,
            "include_reasoning": None,
            "supports_vision": None,
            "supports_video": None,
            "supports_audio": None,
            "transcription": None,
            "media_history": None,
            "thinking_budget": None,
            "tools_enabled": None,
            "excluded_tools": None,
        }
    ]
    audit = (await admin_client.get("/api/admin/audit")).json()[0]
    assert audit["action"] == "model_settings.updated"
    assert audit["details"]["fields"] == ["max_context"]

    await admin_client.put(URL, json={"provider_id": pid, "model_id": "fake-echo"})
    assert (await admin_client.get(URL)).json() == []


async def test_invalid_values_are_refused_in_french(app, admin_client):
    pid = add_provider(app)
    cases = [
        ({"temperature": 3}, "La température doit être comprise entre 0 et 2."),
        ({"top_p": 0}, "Le top-p doit être supérieur à 0 et au plus 1."),
        ({"max_context": 10}, "Le contexte maximum doit être compris entre 256"),
        ({"max_tokens": 0}, "La longueur maximale doit être comprise entre 1"),
        ({"system_prompt": "x" * 20_001}, "Le prompt système est trop long"),
    ]
    for values, message in cases:
        response = await admin_client.put(
            URL, json={"provider_id": pid, "model_id": "fake-echo", **values}
        )
        assert response.status_code == 422, values
        assert message in response.json()["detail"][0]["msg"]
    unknown = await admin_client.put(URL, json={"provider_id": 999, "model_id": "x"})
    assert unknown.status_code == 422
    assert unknown.json()["detail"] == "Fournisseur introuvable."


# --- maximum context -----------------------------------------------------------------


def turn(n: int, size: int = 400) -> list[dict]:
    return [
        {"role": "user", "content": f"question {n} " + "q" * size},
        {"role": "assistant", "content": f"réponse {n} " + "r" * size},
    ]


def test_trimming_removes_the_oldest_messages_first():
    history = turn(1) + turn(2) + turn(3) + [{"role": "user", "content": "dernière"}]
    per_message = estimate_tokens(history[0])
    settings = EffectiveSettings(max_context=per_message * 3 + 10, system_prompt="Pirate !")
    prepared = prepare_request(history, settings)
    assert prepared.messages[0] == {"role": "system", "content": "Pirate !"}
    assert prepared.messages[1]["role"] == "user"  # never starts with an answer
    assert prepared.trimmed == len(history) - (len(prepared.messages) - 1)
    assert prepared.trimmed == 4
    assert [m["content"][:10] for m in prepared.messages[1:]] == [
        "question 3",
        "réponse 3 ",
        "dernière",
    ]


def test_trimming_reserves_the_answer_budget_and_keeps_the_last_message():
    history = turn(1) + [{"role": "user", "content": "x" * 4000}]
    prepared = prepare_request(history, EffectiveSettings(max_context=300, max_tokens=200))
    assert [m["content"][:1] for m in prepared.messages] == ["x"]  # alone, even if too long
    assert prepared.trimmed == 2


def test_no_trimming_without_a_maximum_context():
    history = turn(1) + turn(2)
    assert prepare_request(history, EffectiveSettings()).trimmed == 0


async def test_trimming_is_reported_to_the_interface(app, admin_client):
    pid = add_provider(app)
    await admin_client.put(
        URL, json={"provider_id": pid, "model_id": "fake-echo", "max_context": 256}
    )
    conversation = await new_conversation(admin_client)
    for n in range(3):
        events, sent = await send(app, admin_client, conversation, f"message {n} " + "m" * 500, pid)
    names = [name for name, _ in events]
    assert names[2] == "context_trimmed"
    removed = events[2][1]
    assert removed["removed"] >= 2 and removed["max_context"] == 256
    assert sent["messages"][0]["role"] == "user"
    assert sent["messages"][-1]["content"].startswith("message 2")
    end = events[-1][1]
    assert end["metadata"]["trimmed_messages"] == removed["removed"]
    assert end["metadata"]["max_context"] == 256
