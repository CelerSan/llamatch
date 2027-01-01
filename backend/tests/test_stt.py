"""Step 65: dictation — a recording made in the browser becomes text."""

import base64
import logging
from pathlib import Path

import pytest

from llamatch.transcription.local import LocalWhisper, available_models
from tests.test_transcription import (  # noqa: F401 (fake_faster_whisper: a fixture)
    WAV,
    fake_faster_whisper,
    fake_models,
    use_api,
)

# « Bonjour, peux-tu me donner la météo de demain ? », said by a synthetic voice, as Chrome
# records it (WebM / Opus).
WEBM = (Path(__file__).parent / "fixtures" / "dictation.webm").read_bytes()
IMAGE_MODELS = Path("/opt/whisper")


async def dictate(client, data=WEBM, prefix=""):
    encoded = prefix + base64.b64encode(data).decode()
    return await client.post("/api/stt", json={"data_base64": encoded})


async def test_a_session_is_needed(client):
    assert (await client.get("/api/stt")).status_code == 401
    assert (await dictate(client)).status_code == 401


async def test_off_until_there_is_an_engine(user_client, data_dir):
    assert (await user_client.get("/api/stt")).json() == {"enabled": False, "auto_send": False}
    response = await dictate(user_client)
    assert response.status_code == 409
    assert "désactivée" in response.json()["detail"]
    fake_models(data_dir, "small")
    assert (await user_client.get("/api/stt")).json()["enabled"] is True


async def test_local_engine(fake_faster_whisper, data_dir, user_client, caplog):  # noqa: F811
    fake_models(data_dir, "small")
    caplog.set_level(logging.DEBUG)
    response = await dictate(user_client, prefix="data:audio/webm;codecs=opus;base64,")
    assert response.status_code == 200, response.text
    assert response.json() == {"text": "Bonjour le lama."}
    assert ("transcribe", len(WEBM), None, True) in fake_faster_whisper
    # Nothing is kept: no file, nothing said in the logs.
    assert not [p for p in data_dir.rglob("*") if p.is_file() and p.read_bytes() == WEBM]
    assert "Bonjour le lama" not in caplog.text


async def test_silence_gives_an_empty_text(fake_faster_whisper, data_dir, user_client):  # noqa: F811
    from fake_llm.app import beep_wav

    fake_models(data_dir, "small")
    response = await dictate(user_client, beep_wav(seconds=0.001))
    assert response.json() == {"text": ""}


async def test_api_engine_with_the_language_of_the_settings(admin_client, user_client):
    await use_api(admin_client, language="de")
    text = (await dictate(user_client)).json()["text"]
    assert text == f"Transcription factice (de) de dictation.webm : {len(WEBM)} octets."
    assert "dictation.wav" in (await dictate(user_client, WAV)).json()["text"]


async def test_errors_are_explained(admin_client, user_client):
    await use_api(admin_client, api_model="inconnu")
    response = await dictate(user_client)
    assert response.status_code == 502
    assert response.json()["detail"].startswith("La dictée n'a pas pu être transcrite : ")


@pytest.mark.parametrize("data", [b"", b"bonjour", b"\x89PNG\r\n\x1a\n" + bytes(50), WEBM[:40]])
async def test_only_recordings_are_accepted(admin_client, user_client, data):
    await use_api(admin_client)
    assert (await dictate(user_client, data)).status_code == 422


async def test_not_base64(admin_client, user_client):
    await use_api(admin_client)
    response = await user_client.post("/api/stt", json={"data_base64": "é"})
    assert response.status_code == 422


@pytest.mark.slow
@pytest.mark.skipif(not available_models(IMAGE_MODELS), reason="no Whisper model in the image")
async def test_the_real_model_understands_the_sample():
    model = available_models(IMAGE_MODELS)[0]
    result = await LocalWhisper(model, IMAGE_MODELS).transcribe(WEBM, "dictation.webm", None)
    assert result.language == "fr"
    assert "météo de demain" in result.text.lower()
