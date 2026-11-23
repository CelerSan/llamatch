import pytest
from cryptography.fernet import Fernet
from sqlmodel import Session, select

from llamatch.crypto import SecretBox
from llamatch.llm.catalog import can_use_model
from llamatch.models import User
from tests.conftest import new_client

PROVIDERS = "/api/admin/providers"


async def add_provider(admin_client, name="Faux LLM", url="http://fake-llm/v1", **extra) -> int:
    response = await admin_client.post(PROVIDERS, json={"name": name, "base_url": url, **extra})
    assert response.status_code == 201, response.text
    return response.json()["id"]


# --- connection test -----------------------------------------------------------


async def test_connection_test_with_the_fake_llm(admin_client):
    pid = await add_provider(admin_client)
    result = (await admin_client.post(f"{PROVIDERS}/{pid}/test")).json()
    assert result["ok"] is True
    assert result["model_count"] == 5
    assert result["error"] is None
    assert result["duration_ms"] >= 0


@pytest.mark.parametrize(
    ("url", "message"),
    [
        ("http://unreachable:10000/v1", "Le serveur ne répond pas à cette adresse."),
        ("http://locked/v1", "Clé API refusée."),
        ("http://slow/v1", "Délai dépassé : le serveur n'a pas répondu en 30 secondes."),
    ],
)
async def test_connection_errors_are_explained_in_french(admin_client, url, message):
    pid = await add_provider(admin_client, url=url)
    result = (await admin_client.post(f"{PROVIDERS}/{pid}/test")).json()
    assert result == {
        "ok": False,
        "duration_ms": result["duration_ms"],
        "model_count": 0,
        "error": message,
    }


async def test_unreadable_api_key_is_explained(app, admin_client):
    pid = await add_provider(admin_client, api_key="sk-test-1234")
    # Simulates a lost or replaced secret.key: the stored key can no longer be decrypted.
    app.state.secret_box = SecretBox(Fernet.generate_key())
    result = (await admin_client.post(f"{PROVIDERS}/{pid}/test")).json()
    assert result["ok"] is False
    assert "secret.key" in result["error"]


async def test_api_key_is_sent_as_bearer_token(app, admin_client):
    seen = {}

    class Spy(type(app.state.model_catalog.transport)):
        async def handle_async_request(self, request):
            seen["authorization"] = request.headers.get("authorization")
            return await super().handle_async_request(request)

    app.state.model_catalog.transport = Spy()
    pid = await add_provider(admin_client, api_key="sk-test-1234")
    await admin_client.post(f"{PROVIDERS}/{pid}/test")
    assert seen["authorization"] == "Bearer sk-test-1234"


# --- model list and cache -------------------------------------------------------


async def test_provider_models_list(admin_client):
    pid = await add_provider(admin_client)
    models = (await admin_client.get(f"{PROVIDERS}/{pid}/models")).json()
    assert [m["id"] for m in models] == [
        "fake-artifact",
        "fake-echo",
        "fake-slow",
        "fake-thinker",
        "fake-tools",
    ]
    assert {m["visibility"] for m in models} == {"all"}


async def test_provider_models_error_is_502(admin_client):
    pid = await add_provider(admin_client, url="http://unreachable/v1")
    response = await admin_client.get(f"{PROVIDERS}/{pid}/models")
    assert response.status_code == 502
    assert response.json()["detail"] == "Le serveur ne répond pas à cette adresse."


async def test_model_list_is_cached_for_60_seconds(app, admin_client):
    pid = await add_provider(admin_client)
    transport = app.state.model_catalog.transport
    await admin_client.get(f"{PROVIDERS}/{pid}/models")
    calls = transport.calls
    await admin_client.get(f"{PROVIDERS}/{pid}/models")
    await admin_client.get("/api/models")
    assert transport.calls == calls  # served from the cache

    app.state.model_catalog.ttl = 0  # cache expired
    await admin_client.get(f"{PROVIDERS}/{pid}/models")
    assert transport.calls == calls + 1


async def test_editing_a_provider_clears_its_cache(app, admin_client):
    pid = await add_provider(admin_client)
    assert len((await admin_client.get(f"{PROVIDERS}/{pid}/models")).json()) == 5
    await admin_client.patch(f"{PROVIDERS}/{pid}", json={"base_url": "http://unreachable/v1"})
    assert (await admin_client.get(f"{PROVIDERS}/{pid}/models")).status_code == 502


# --- models available to users ---------------------------------------------------


async def test_available_models_for_a_user(admin_client, user_client):
    pid = await add_provider(admin_client)
    models = (await user_client.get("/api/models")).json()
    assert len(models) == 5
    assert models[0] == {
        "provider_id": pid,
        "provider_name": "Faux LLM",
        "model_id": "fake-artifact",
        # Step 29a: what the model reads (the fake LLM announces nothing).
        "supports_vision": False,
        "supports_video": False,
        "supports_audio": False,
        "context_length": None,
        "detected": {"vision": None, "video": None, "audio": None, "context_length": None},
        "video_cost": None,  # step 29f: not measured
        "hidden": False,  # step 30 retouches
        "favorite": False,
        "manual": False,
    }
    for model in models:
        assert "base_url" not in model and "api_key" not in str(model)
        assert "fake-llm/v1" not in str(model)


async def test_disabled_and_unreachable_providers_are_skipped(admin_client, user_client):
    await add_provider(admin_client)
    await add_provider(admin_client, name="Éteint", enabled=False)
    await add_provider(admin_client, name="En panne", url="http://unreachable/v1")
    names = {m["provider_name"] for m in (await user_client.get("/api/models")).json()}
    assert names == {"Faux LLM"}


async def test_admin_only_model_is_hidden_from_simple_users(app, admin_client, user_client):
    pid = await add_provider(admin_client)
    response = await admin_client.put(
        f"{PROVIDERS}/{pid}/model-access", json={"model_id": "fake-thinker", "visibility": "admins"}
    )
    assert response.status_code == 204

    user_models = {m["model_id"] for m in (await user_client.get("/api/models")).json()}
    admin_models = {m["model_id"] for m in (await admin_client.get("/api/models")).json()}
    assert "fake-thinker" not in user_models
    assert "fake-thinker" in admin_models
    listed = (await admin_client.get(f"{PROVIDERS}/{pid}/models")).json()
    assert next(m for m in listed if m["id"] == "fake-thinker")["visibility"] == "admins"

    # Access check used when a message is sent (step 14 will answer 403 on False).
    with Session(app.state.engine) as s:
        alice = s.exec(select(User).where(User.username == "alice")).one()
        admin = s.exec(select(User).where(User.username == "admin")).one()
        assert not can_use_model(s, alice, pid, "fake-thinker")
        assert can_use_model(s, admin, pid, "fake-thinker")
        assert can_use_model(s, alice, pid, "fake-echo")

    # Back to "all".
    await admin_client.put(
        f"{PROVIDERS}/{pid}/model-access", json={"model_id": "fake-thinker", "visibility": "all"}
    )
    user_models = {m["model_id"] for m in (await user_client.get("/api/models")).json()}
    assert "fake-thinker" in user_models


async def test_model_access_requires_a_valid_visibility(admin_client):
    pid = await add_provider(admin_client)
    response = await admin_client.put(
        f"{PROVIDERS}/{pid}/model-access", json={"model_id": "fake-echo", "visibility": "nobody"}
    )
    assert response.status_code == 422


async def test_models_route_requires_login(app):
    async with new_client(app) as anonymous:
        assert (await anonymous.get("/api/models")).status_code == 401


async def test_failed_test_invalidates_even_a_fresh_cache(app, admin_client, user_client):
    from llamatch.llm.openai_compat import ModelInfo

    pid = await add_provider(admin_client, url="http://unreachable/v1")
    app.state.model_catalog.remember(pid, [ModelInfo(id="ghost-model")])
    assert [m["model_id"] for m in (await user_client.get("/api/models")).json()] == ["ghost-model"]
    assert (await admin_client.post(f"{PROVIDERS}/{pid}/test")).json()["ok"] is False
    assert (await user_client.get("/api/models")).json() == []
