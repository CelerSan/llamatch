"""Reading answers aloud: the speech server setting, speech through the fake LLM, errors."""

import json

from sqlmodel import Session

from llamatch.models import AppSetting

FAKE = "http://fake-llm/v1"


async def configure(admin_client, **changes):
    body = {"enabled": True, "base_url": FAKE, "model": "tts-1", "voice": "alloy", "speed": 1.0}
    body.update(changes)
    return await admin_client.put("/api/admin/tts", json=body)


async def test_off_by_default(admin_client, user_client):
    assert (await user_client.get("/api/tts")).json() == {"enabled": False}
    assert (await admin_client.get("/api/admin/tts")).json() == {
        "enabled": False,
        "base_url": "",
        "api_key_last4": None,
        "model": "tts-1",
        "voice": "alloy",
        "speed": 1.0,
    }
    response = await user_client.post("/api/tts", json={"text": "Bonjour"})
    assert response.status_code == 409
    assert "Administration > Système > Audio et vidéo" in response.json()["detail"]


async def test_admin_configures_and_user_hears_audio(admin_client, user_client):
    response = await configure(admin_client, base_url=" http://fake-llm/v1/ ", voice="ff_siwis")
    assert response.status_code == 200, response.text
    assert response.json()["base_url"] == FAKE
    assert (await user_client.get("/api/tts")).json() == {"enabled": True}

    response = await user_client.post("/api/tts", json={"text": "  Bonjour à toi.  "})
    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/wav"
    assert response.headers["cache-control"] == "no-store"
    assert response.content[:4] == b"RIFF" and response.content[8:12] == b"WAVE"


async def test_settings_reach_the_speech_server(app, admin_client, user_client):
    await configure(admin_client, model="kokoro", voice="ff_siwis", speed=1.5)
    await user_client.post("/api/tts", json={"text": "Salut"})
    assert app.state.model_catalog.transport.speech_requests == [
        {
            "model": "kokoro",
            "voice": "ff_siwis",
            "input": "Salut",
            "speed": 1.5,
            "response_format": "mp3",
        }
    ]


async def test_api_key_is_stored_encrypted_and_never_shown(app, admin_client):
    response = await configure(admin_client, api_key="sk-secret-1234")
    assert response.json()["api_key_last4"] == "1234"
    assert "sk-secret" not in response.text
    with Session(app.state.engine) as s:
        raw = s.get(AppSetting, "tts").value
    assert "sk-secret" not in raw and json.loads(raw)["api_key_encrypted"]
    # Not sent again: kept. Empty: removed.
    response = await configure(admin_client, voice="nova")
    assert response.json()["api_key_last4"] == "1234"
    assert (await admin_client.get("/api/admin/tts")).json()["api_key_last4"] == "1234"
    response = await configure(admin_client, api_key="")
    assert response.json()["api_key_last4"] is None
    audit = (await admin_client.get("/api/admin/audit")).text
    assert "sk-secret" not in audit


async def test_key_is_sent_to_the_speech_server(app, admin_client, user_client):
    await configure(admin_client, base_url="http://locked/v1", api_key="sk-secret-1234")
    response = await user_client.post("/api/tts", json={"text": "Bonjour"})
    assert response.status_code == 502
    assert "Clé API refusée" in response.json()["detail"]


async def test_speech_server_errors_are_explained(admin_client, user_client):
    await configure(admin_client, voice="inconnue")
    response = await user_client.post("/api/tts", json={"text": "Bonjour"})
    assert response.status_code == 502
    assert response.json()["detail"].startswith("La lecture a échoué")
    assert "Voix inconnue" in response.json()["detail"]

    await configure(admin_client, base_url="http://unreachable/v1")
    response = await user_client.post("/api/tts", json={"text": "Bonjour"})
    assert response.status_code == 502
    assert "ne répond pas" in response.json()["detail"]


async def test_text_is_checked(admin_client, user_client):
    await configure(admin_client)
    for text in ("", "   "):
        response = await user_client.post("/api/tts", json={"text": text})
        assert response.status_code == 422
        assert "rien à lire" in response.json()["detail"][0]["msg"]
    response = await user_client.post("/api/tts", json={"text": "a" * 4097})
    assert response.status_code == 422
    assert (await user_client.post("/api/tts", json={"text": "a" * 4096})).status_code == 200


async def test_invalid_settings_are_refused(admin_client):
    for changes in (
        {"base_url": "pas une adresse"},
        {"base_url": ""},
        {"speed": 0.1},
        {"speed": 5},
        {"voice": "  "},
        {"model": ""},
    ):
        response = await configure(admin_client, **changes)
        assert response.status_code == 422, changes
    # Turned off, the address may stay empty.
    assert (await configure(admin_client, enabled=False, base_url="")).status_code == 200


async def test_turning_it_off_keeps_the_settings(admin_client, user_client):
    await configure(admin_client, voice="ff_siwis")
    response = await configure(admin_client, enabled=False, voice="ff_siwis")
    assert response.json()["base_url"] == FAKE
    assert (await user_client.get("/api/tts")).json() == {"enabled": False}
    assert (await user_client.post("/api/tts", json={"text": "Bonjour"})).status_code == 409


async def test_only_admins_change_the_setting(user_client):
    assert (await user_client.get("/api/admin/tts")).status_code == 403
    assert (await user_client.put("/api/admin/tts", json={})).status_code == 403
