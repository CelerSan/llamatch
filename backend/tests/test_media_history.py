"""Step 29f: media of older messages are not sent again by default (their text still is)."""

from tests.test_attachments import PNG, new_conversation, send, upload
from tests.test_chat import add_provider
from tests.test_transcription import WAV, upload_audio, use_api
from tests.test_video import model_reads, upload_video

URL = "/api/admin/video"


async def three_turns(app, client, pid):
    """Turn 1: an image and a text file; turn 2: a video; turn 3: plain text."""
    conversation = await new_conversation(client)
    image = (await upload(client, PNG)).json()["id"]
    note = (await upload(client, b"liste de courses", "courses.txt")).json()["id"]
    await send(client, conversation, "premier", pid, [image, note])
    video = (await upload_video(client, provider_id=pid)).json()["id"]
    await send(client, conversation, "deuxième", pid, [video])
    await send(client, conversation, "troisième", pid)
    return app.state.model_catalog.transport.chat_requests[-1]["messages"]


def kinds(message) -> list[str]:
    content = message["content"]
    return ["text"] if isinstance(content, str) else [p["type"] for p in content]


def text(message) -> str:
    content = message["content"]
    return content if isinstance(content, str) else content[0]["text"]


async def test_by_default_only_the_last_message_with_media_sends_them(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    await model_reads(admin_client, pid, supports_vision=True, supports_video=True)
    assert (await admin_client.get(URL)).json() == {"frames": 8, "media_history": "last"}
    sent = await three_turns(app, admin_client, pid)
    first, second, last = sent[0], sent[2], sent[4]
    assert kinds(first) == ["text"]  # the image is only mentioned…
    assert text(first).startswith("[Image envoyée plus haut, non renvoyée : photo.png]\n\n")
    assert "Fichier joint : courses.txt\n```\nliste de courses\n```" in text(first)  # …text kept
    assert kinds(second) == ["text", "video_url"]  # the last message holding media
    assert "Transcription du son de la vidéo jointe" in text(second)
    assert last["content"] == "troisième"


async def test_every_message_when_asked(app, admin_client):
    pid = add_provider(app)
    await model_reads(admin_client, pid, supports_vision=True, supports_video=True)
    response = await admin_client.put(URL, json={"frames": 8, "media_history": "all"})
    assert response.json()["media_history"] == "all"
    sent = await three_turns(app, admin_client, pid)
    assert kinds(sent[0]) == ["text", "image_url"]
    assert kinds(sent[2]) == ["text", "video_url"]


async def test_each_model_can_choose(app, admin_client):
    pid = add_provider(app)
    await model_reads(admin_client, pid, supports_vision=True, media_history="all")
    response = await admin_client.get("/api/admin/model-settings")
    assert response.json()[0]["media_history"] == "all"
    sent = await three_turns(app, admin_client, pid)  # machine-wide: "last"; this model: "all"
    assert kinds(sent[0]) == ["text", "image_url"]
    bad = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "media_history": "jamais"},
    )
    assert bad.status_code == 422


async def test_old_recordings_keep_their_transcript(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    await model_reads(admin_client, pid, supports_audio=True)
    conversation = await new_conversation(admin_client)
    sound = (await upload_audio(admin_client, WAV, "note.wav", pid)).json()["id"]
    await send(admin_client, conversation, "écoute", pid, [sound])
    image = (await upload(admin_client, PNG)).json()["id"]
    await send(admin_client, conversation, "regarde", pid, [image])
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert kinds(sent[0]) == ["text"]
    assert text(sent[0]).startswith(
        "[Enregistrement audio envoyé plus haut, non renvoyé : note.wav]\n\n"
        "Transcription de l'audio joint : note.wav"
    )
    assert kinds(sent[2]) == ["text", "image_url"]


async def test_invalid_setting(admin_client, user_client):
    response = await admin_client.put(URL, json={"frames": 8, "media_history": "parfois"})
    assert response.status_code == 422
    assert (await user_client.put(URL, json={"frames": 8})).status_code == 403
