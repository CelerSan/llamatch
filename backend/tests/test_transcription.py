"""Step 29d: audio recordings sent with a message, transcribed locally or through an API."""

import sys
import types

import pytest

from fake_llm.app import beep_wav
from llamatch.attachments import detect_audio
from llamatch.transcription import TranscriptionError
from llamatch.transcription.local import LocalWhisper, available_models
from tests.test_attachments import new_conversation, send, upload
from tests.test_chat import add_provider, parse_sse

WAV = beep_wav()
OGG = b"OggS\x00\x02" + bytes(200)
URL = "/api/admin/transcription"


def answer_text(response) -> str:
    return "".join(d["text"] for n, d in parse_sse(response.text) if n == "content_delta")


async def use_api(admin_client, **changes):
    body = {"engine": "api", "api_base_url": "http://fake-llm/v1", "api_model": "whisper-1"}
    body.update(changes)
    response = await admin_client.put(URL, json=body)
    assert response.status_code == 200, response.text
    return response.json()


async def upload_audio(client, data=WAV, name="note.wav", provider_id=None, model="fake-echo"):
    payload = {"filename": name, "data_base64": __import__("base64").b64encode(data).decode()}
    if provider_id is not None:
        payload |= {"provider_id": provider_id, "model": model}
    return await client.post("/api/attachments", json=payload)


def fake_models(data_dir, *names):
    """Model folders like the image's /opt/whisper (see conftest: LLAMATCH_WHISPER_DIR)."""
    root = data_dir.parent / "whisper"
    for name in names:
        (root / name).mkdir(parents=True)
        (root / name / "model.bin").write_bytes(b"fake")
    return root


# --- recognising recordings -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("data", "mime"),
    [
        (WAV, "audio/wav"),
        (b"ID3\x04\x00" + bytes(50), "audio/mpeg"),
        (b"\xff\xfb\x90\x64" + bytes(50), "audio/mpeg"),
        (OGG, "audio/ogg"),
        (b"fLaC" + bytes(50), "audio/flac"),
        (b"\x00\x00\x00\x20ftypM4A " + bytes(50), "audio/mp4"),
        (b"\x00\x00\x00\x20ftypisom" + bytes(50), None),  # an MP4 video: step 29e
        (b"RIFF\x00\x00\x00\x00WEBPVP8 ", None),  # an image
        (b"bonjour", None),
    ],
)
def test_recordings_are_recognised_from_their_content(data, mime):
    assert detect_audio(data) == mime


# --- settings ----------------------------------------------------------------------------------


async def test_default_engine_depends_on_the_image(admin_client, data_dir):
    body = (await admin_client.get(URL)).json()
    assert body["engine"] == "off" and body["local_models"] == []
    fake_models(data_dir, "small", "base")
    body = (await admin_client.get(URL)).json()
    assert body["engine"] == "local" and body["local_models"] == ["base", "small"]


async def test_settings_are_checked_and_the_key_kept_secret(admin_client, data_dir):
    response = await admin_client.put(URL, json={"engine": "local"})
    assert response.status_code == 422
    assert "WHISPER_MODEL" in response.json()["detail"]
    response = await admin_client.put(URL, json={"engine": "api"})
    assert response.json()["detail"] == "Indique l'adresse du serveur de transcription."
    response = await admin_client.put(URL, json={"engine": "off", "language": "français"})
    assert response.status_code == 422
    fake_models(data_dir, "small")
    response = await admin_client.put(URL, json={"engine": "local", "local_model": "large-v3"})
    assert response.json()["detail"] == "Ce modèle Whisper n'est pas inclus."

    body = await use_api(admin_client, api_key="sk-whisper-4321", language="EN")
    assert body["api_key_last4"] == "4321" and body["language"] == "en"
    assert "sk-whisper" not in str(body)
    assert (await use_api(admin_client))["api_key_last4"] == "4321"  # not sent: kept
    assert (await use_api(admin_client, api_key=""))["api_key_last4"] is None
    assert "sk-whisper" not in (await admin_client.get("/api/admin/audit")).text


async def test_only_admins_change_the_setting(user_client):
    assert (await user_client.get(URL)).status_code == 403


# --- local engine (faster-whisper replaced by a fake: no real model in tests) -------------------


@pytest.fixture
def fake_faster_whisper(monkeypatch):
    calls = []

    class WhisperModel:
        def __init__(self, path, **options):
            calls.append(("load", path, options))

        def transcribe(self, audio, language=None, vad_filter=False):
            data = audio.read()
            calls.append(("transcribe", len(data), language, vad_filter))
            if data.startswith(b"casse"):
                raise RuntimeError("Invalid data found when processing input")
            if data.startswith(b"RIFF") and len(data) < 100:
                return iter([]), types.SimpleNamespace(language="fr", duration=0.0)
            segments = [
                types.SimpleNamespace(text=" Bonjour"),
                types.SimpleNamespace(text=" le lama. "),
            ]
            return iter(segments), types.SimpleNamespace(language=language or "fr", duration=2.0)

    module = types.ModuleType("faster_whisper")
    module.WhisperModel = WhisperModel
    monkeypatch.setitem(sys.modules, "faster_whisper", module)
    from llamatch.transcription import local

    monkeypatch.setattr(local, "_models", {})
    return calls


async def test_local_engine(fake_faster_whisper, data_dir):
    root = fake_models(data_dir, "small")
    assert available_models(root) == ["small"]
    result = await LocalWhisper("small", root).transcribe(WAV, "note.wav", "fr")
    assert result.text == "Bonjour le lama."
    assert result.language == "fr" and result.duration == 2.0
    await LocalWhisper("small", root).transcribe(WAV, "note.wav", None)
    load = [c for c in fake_faster_whisper if c[0] == "load"]
    assert load == [
        (
            "load",
            str(root / "small"),
            {"device": "cpu", "compute_type": "int8", "local_files_only": True},
        )
    ]
    assert ("transcribe", len(WAV), "fr", True) in fake_faster_whisper

    with pytest.raises(TranscriptionError, match="abîmé ou illisible"):
        await LocalWhisper("small", root).transcribe(b"casse", "x.wav", None)
    with pytest.raises(TranscriptionError, match="« medium » n'est pas inclus"):
        await LocalWhisper("medium", root).transcribe(WAV, "x.wav", None)


async def test_local_engine_through_an_upload(app, fake_faster_whisper, data_dir, user_client):
    fake_models(data_dir, "small")  # default engine: local
    pid = add_provider(app)
    body = (await upload_audio(user_client, provider_id=pid)).json()
    assert body["mime_type"] == "audio/wav"
    assert body["tokens"] == 4  # "Bonjour le lama."
    conversation = await new_conversation(user_client)
    await send(user_client, conversation, "Résume", pid, [body["id"]])
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    assert sent["content"] == (
        "Transcription de l'audio joint : note.wav\n```\nBonjour le lama.\n```\n\nRésume"
    )
    silence = await upload_audio(user_client, beep_wav(seconds=0.001), "vide.wav", pid)
    assert silence.status_code == 422
    assert silence.json()["detail"] == "Aucune parole n'a été reconnue dans ce fichier audio."


async def test_without_faster_whisper_the_message_is_clear(monkeypatch, data_dir):
    monkeypatch.setitem(sys.modules, "faster_whisper", None)  # import fails
    from llamatch.transcription import local

    monkeypatch.setattr(local, "_models", {})
    root = fake_models(data_dir, "small")
    with pytest.raises(TranscriptionError, match="WHISPER_MODEL=none"):
        await LocalWhisper("small", root).transcribe(WAV, "x.wav", None)


# --- API engine (fake LLM) and what the model receives -----------------------------------------


async def test_api_engine_and_the_message_sent(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client, language="en")
    response = await upload_audio(admin_client, OGG, "réunion.ogg", pid)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["mime_type"] == "audio/ogg"
    text = f"Transcription factice (en) de réunion.ogg : {len(OGG)} octets."
    assert body["tokens"] == -(-len(text.encode()) // 4)
    served = await admin_client.get(f"/api/attachments/{body['id']}")
    assert served.headers["content-type"] == "audio/ogg"
    assert served.headers["content-disposition"].startswith("inline")

    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "#audio", pid, [body["id"]])
    assert answer_text(response) == "Aucun son reçu."  # this model does not hear audio
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    assert (
        sent["content"]
        == f"Transcription de l'audio joint : réunion.ogg\n```\n{text}\n```\n\n#audio"
    )


async def test_a_model_that_hears_audio_also_gets_the_recording(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "supports_audio": True},
    )
    wav = (await upload_audio(admin_client, WAV, "note.wav", pid)).json()["id"]
    ogg = (await upload_audio(admin_client, OGG, "note.ogg", pid)).json()["id"]
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "#audio", pid, [wav, ogg])
    assert answer_text(response) == "Sons reçus : 1 (wav)."  # the OpenAI format: WAV, MP3
    parts = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]["content"]
    assert [p["type"] for p in parts] == ["text", "input_audio"]
    assert parts[0]["text"].count("Transcription de l'audio joint") == 2


async def test_transcription_off(app, admin_client):
    pid = add_provider(app)
    await admin_client.put(URL, json={"engine": "off"})
    response = await upload_audio(admin_client, WAV, "note.wav", pid)
    assert response.status_code == 422
    assert response.json()["detail"] == (
        "La transcription est désactivée et ce modèle ne comprend pas l'audio "
        "(Administration > Système > Audio et vidéo)."
    )
    # A model that hears audio gets the recording alone.
    await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "supports_audio": True},
    )
    body = (await upload_audio(admin_client, WAV, "note.wav", pid)).json()
    assert body["tokens"] is None
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "#audio", pid, [body["id"]])
    assert answer_text(response) == "Sons reçus : 1 (wav)."


async def test_each_model_can_choose_its_engine(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    await admin_client.put(URL, json={"engine": "off", "api_base_url": "http://fake-llm/v1"})
    response = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "transcription": "api"},
    )
    assert response.json()["transcription"] == "api"
    assert (await upload_audio(admin_client, WAV, "a.wav", pid)).status_code == 201
    other = await upload_audio(admin_client, WAV, "a.wav", pid, model="fake-slow")
    assert other.status_code == 422  # this one follows the machine-wide choice: off
    bad = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "transcription": "magie"},
    )
    assert bad.status_code == 422


async def test_api_errors_are_explained(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client, api_model="inconnu")
    response = await upload_audio(admin_client, WAV, "a.wav", pid)
    assert response.status_code == 422
    assert response.json()["detail"].startswith("La transcription a échoué : ")
    assert "Modèle de transcription inconnu" in response.json()["detail"]
    await use_api(admin_client, api_base_url="http://unreachable/v1")
    response = await upload_audio(admin_client, WAV, "a.wav", pid)
    assert "ne répond pas à cette adresse" in response.json()["detail"]
    await use_api(admin_client, api_base_url="http://locked/v1", api_key="sk-x")
    response = await upload_audio(admin_client, WAV, "a.wav", pid)
    assert "Clé API refusée" in response.json()["detail"]


async def test_a_model_the_user_cannot_use_is_ignored(app, admin_client, user_client):
    pid = add_provider(app)
    await use_api(admin_client)
    await admin_client.put(
        f"/api/admin/providers/{pid}/model-access",
        json={"model_id": "fake-echo", "visibility": "admins"},
    )
    await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "transcription": "off"},
    )
    # alice may not use fake-echo: its "off" does not apply, the machine-wide API does.
    assert (await upload_audio(user_client, WAV, "a.wav", pid)).status_code == 201


async def test_an_image_or_a_text_never_goes_through_transcription(app, admin_client):
    from tests.test_attachments import PNG

    await admin_client.put(URL, json={"engine": "off"})
    assert (await upload(admin_client, PNG)).status_code == 201
    assert (await upload(admin_client, b"notes", "n.txt")).status_code == 201
