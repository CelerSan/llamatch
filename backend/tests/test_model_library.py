"""Step 30 retouches: hidden models, models added by hand, favourites, roles (default model,
title model) and the model library of the administration."""

from tests.test_attachments import new_conversation, send
from tests.test_chat import add_provider, parse_sse

PROVIDERS = "/api/admin/providers"
LIBRARY = "/api/admin/models"


def picker(models) -> list[str]:
    return [m["model_id"] for m in models if not m["hidden"]]


async def access(client, pid, model, visibility):
    response = await client.put(
        f"{PROVIDERS}/{pid}/model-access", json={"model_id": model, "visibility": visibility}
    )
    assert response.status_code == 204, response.text


async def test_a_hidden_model_leaves_the_picker_but_keeps_working(app, admin_client, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    await send(user_client, conversation, "avant", pid)  # fake-echo, before it is hidden
    await access(admin_client, pid, "fake-echo", "hidden")
    models = (await user_client.get("/api/models")).json()
    echo = next(m for m in models if m["model_id"] == "fake-echo")
    assert echo["hidden"] is True  # still described, for the conversations using it…
    assert "fake-echo" not in picker(models)  # …but not offered
    response = await send(user_client, conversation, "après", pid)
    assert response.status_code == 200
    assert "Écho : après" in "".join(
        d["text"] for n, d in parse_sse(response.text) if n == "content_delta"
    )


async def test_show_or_hide_every_model(app, admin_client, user_client):
    pid = add_provider(app)
    await access(admin_client, pid, "fake-thinker", "admins")
    hidden = (
        await admin_client.put(f"{PROVIDERS}/{pid}/model-access/all", json={"action": "hide"})
    ).json()
    assert {m["visibility"] for m in hidden} == {"hidden"}
    assert picker((await user_client.get("/api/models")).json()) == []
    shown = (
        await admin_client.put(f"{PROVIDERS}/{pid}/model-access/all", json={"action": "show"})
    ).json()
    assert {m["id"]: m["visibility"] for m in shown}["fake-echo"] == "all"
    assert {m["id"]: m["visibility"] for m in shown}["fake-thinker"] == "all"  # was hidden last
    bad = await admin_client.put(f"{PROVIDERS}/{pid}/model-access/all", json={"action": "tout"})
    assert bad.status_code == 422


async def test_models_added_by_hand(app, admin_client, user_client):
    pid = add_provider(app)
    response = await admin_client.post(
        f"{PROVIDERS}/{pid}/manual-models", json={"model_id": "  mon-modele "}
    )
    assert response.status_code == 201 and response.json() == ["mon-modele"]
    listed = (await admin_client.get(f"{PROVIDERS}/{pid}/models")).json()
    assert listed[-1] == {"id": "mon-modele", "owned_by": None, "visibility": "all", "manual": True}
    model = next(
        m for m in (await user_client.get("/api/models")).json() if m["model_id"] == "mon-modele"
    )
    assert model["manual"] is True
    # The fake server answers any model name: the conversation works.
    conversation = await new_conversation(user_client)
    assert (
        await send(user_client, conversation, "salut", pid, model="mon-modele")
    ).status_code == 200
    # Adding a model the server lists changes nothing visible.
    await admin_client.post(f"{PROVIDERS}/{pid}/manual-models", json={"model_id": "fake-echo"})
    names = [m["id"] for m in (await admin_client.get(f"{PROVIDERS}/{pid}/models")).json()]
    assert names.count("fake-echo") == 1
    remove = await admin_client.delete(
        f"{PROVIDERS}/{pid}/manual-models", params={"model_id": "mon-modele"}
    )
    assert remove.status_code == 204
    names = [m["id"] for m in (await admin_client.get(f"{PROVIDERS}/{pid}/models")).json()]
    assert "mon-modele" not in names
    missing = await admin_client.delete(
        f"{PROVIDERS}/{pid}/manual-models", params={"model_id": "inconnu"}
    )
    assert missing.status_code == 404
    assert (
        await admin_client.post(f"{PROVIDERS}/{pid}/manual-models", json={"model_id": " "})
    ).status_code == 422


async def test_favourites(app, admin_client, user_client):
    pid = add_provider(app)
    response = await admin_client.put(
        f"{LIBRARY}/favorite", json={"provider_id": pid, "model_id": "fake-slow", "favorite": True}
    )
    assert response.status_code == 204
    models = (await user_client.get("/api/models")).json()
    assert [m["model_id"] for m in models if m["favorite"]] == ["fake-slow"]
    await admin_client.put(
        f"{LIBRARY}/favorite", json={"provider_id": pid, "model_id": "fake-slow", "favorite": False}
    )
    assert not any(m["favorite"] for m in (await user_client.get("/api/models")).json())
    bad = await admin_client.put(
        f"{LIBRARY}/favorite", json={"provider_id": 999, "model_id": "x", "favorite": True}
    )
    assert bad.status_code == 422


async def test_the_library_shows_everything_with_roles(app, admin_client):
    pid = add_provider(app)
    add_provider(app, name="Éteint", enabled=False)
    add_provider(app, name="Ailleurs", base_url="http://unreachable/v1")
    await access(admin_client, pid, "fake-tools", "hidden")
    await admin_client.put(
        "/api/admin/default-model", json={"provider_id": pid, "model_id": "fake-echo"}
    )
    await admin_client.put(
        f"{LIBRARY}/title-model", json={"provider_id": pid, "model_id": "fake-slow"}
    )
    library = (await admin_client.get(LIBRARY)).json()
    assert [p["name"] for p in library] == ["Ailleurs", "Faux", "Éteint"]
    unreachable, faux, off = library
    assert unreachable["error"] and unreachable["models"] == []
    assert off["enabled"] is False and off["models"] == []
    models = {m["model_id"]: m for m in faux["models"]}
    assert models["fake-echo"]["roles"] == ["default"]
    assert models["fake-slow"]["roles"] == ["title"]
    assert models["fake-tools"]["visibility"] == "hidden" and models["fake-tools"]["hidden"] is True
    assert not any(m["missing"] for m in faux["models"])


async def test_a_role_model_no_longer_listed_is_flagged(app, admin_client):
    pid = add_provider(app)
    await admin_client.put(
        "/api/admin/default-model", json={"provider_id": pid, "model_id": "ancien-modele"}
    )
    faux = (await admin_client.get(LIBRARY)).json()[0]
    gone = next(m for m in faux["models"] if m["model_id"] == "ancien-modele")
    assert gone["missing"] is True and gone["roles"] == ["default"]


async def test_the_title_model_writes_titles(app, admin_client):
    pid = add_provider(app)
    assert (await admin_client.get(f"{LIBRARY}/title-model")).json() == {
        "provider_id": None,
        "model_id": None,
    }
    response = await admin_client.put(
        f"{LIBRARY}/title-model", json={"provider_id": pid, "model_id": "fake-thinker"}
    )
    assert response.json() == {"provider_id": pid, "model_id": "fake-thinker"}
    conversation = (await admin_client.post("/api/conversations", json={})).json()["id"]
    response = await send(admin_client, conversation, "Raconte une histoire", pid)
    assert dict(parse_sse(response.text))["conversation_title"]["title"] == "Raconte une histoire"
    requests = app.state.model_catalog.transport.chat_requests
    assert requests[-2]["model"] == "fake-echo"  # the answer
    assert requests[-1]["model"] == "fake-thinker"  # the title
    # Back to the default: the conversation's model.
    await admin_client.put(f"{LIBRARY}/title-model", json={"provider_id": None, "model_id": None})
    conversation = (await admin_client.post("/api/conversations", json={})).json()["id"]
    await send(admin_client, conversation, "Encore", pid)
    assert app.state.model_catalog.transport.chat_requests[-1]["model"] == "fake-echo"


async def test_an_unusable_title_model_falls_back(app, admin_client):
    pid = add_provider(app)
    off = add_provider(app, name="Éteint", enabled=False)
    await admin_client.put(
        f"{LIBRARY}/title-model", json={"provider_id": off, "model_id": "fake-thinker"}
    )
    conversation = (await admin_client.post("/api/conversations", json={})).json()["id"]
    response = await send(admin_client, conversation, "Bonjour", pid)
    assert "conversation_title" in dict(parse_sse(response.text))
    assert app.state.model_catalog.transport.chat_requests[-1]["model"] == "fake-echo"


async def test_deleting_a_provider_forgets_its_library_entries(app, admin_client):
    pid = add_provider(app)
    await admin_client.post(f"{PROVIDERS}/{pid}/manual-models", json={"model_id": "mon-modele"})
    await admin_client.put(
        f"{LIBRARY}/favorite", json={"provider_id": pid, "model_id": "fake-echo", "favorite": True}
    )
    assert (await admin_client.delete(f"{PROVIDERS}/{pid}")).status_code == 204
    from sqlmodel import Session

    from llamatch import model_library

    with Session(app.state.engine) as s:
        assert model_library.manual_models(s, pid) == [] and model_library.favorites(s) == set()


async def test_only_admins(user_client):
    assert (await user_client.get(LIBRARY)).status_code == 403
    assert (await user_client.put(f"{LIBRARY}/title-model", json={})).status_code == 403
