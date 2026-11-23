"""Step 29e: videos sent with a message (native for models that see videos, else still images,
plus the transcript of their sound)."""

import base64
import io
import math

import pytest

from llamatch.video import (
    VideoError,
    detect_container,
    extract_frames,
    probe,
    timestamp,
)
from tests.test_attachments import new_conversation, send
from tests.test_chat import add_provider, parse_sse
from tests.test_transcription import answer_text, use_api

RED, GREEN, BLUE = (220, 20, 20), (20, 200, 20), (20, 20, 220)


def make_video(fmt="mp4", codec="libx264", colors=(RED, GREEN, BLUE), seconds=1, sound=True):
    """A real little video: one second of each colour (10 images a second), with a beep for
    the whole length (or only the beep when there is no colour). No numpy: it comes only with
    faster-whisper."""
    import struct

    import av
    from PIL import Image

    out = io.BytesIO()
    with av.open(out, mode="w", format=fmt) as container:
        video = container.add_stream(codec, rate=10) if colors else None
        if video is not None:
            video.width, video.height, video.pix_fmt = 64, 48, "yuv420p"
        audio = None
        if sound:
            audio = container.add_stream("aac" if fmt == "mp4" else "libopus", rate=48000)
            audio.layout = "mono"
        if video is not None:
            for color in colors:
                frame = av.VideoFrame.from_image(Image.new("RGB", (64, 48), color))
                for _ in range(10 * seconds):
                    for packet in video.encode(frame):
                        container.mux(packet)
            for packet in video.encode():
                container.mux(packet)
        if audio is not None:
            samples = 48000 * seconds * max(1, len(colors))
            size = 960
            for start in range(0, samples, size):
                count = min(size, samples - start)
                frame = av.AudioFrame(format="flt", layout="mono", samples=count)
                frame.planes[0].update(
                    b"".join(
                        struct.pack("<f", 0.2 * math.sin(2 * math.pi * 440 * (start + i) / 48000))
                        for i in range(count)
                    )
                )
                frame.sample_rate = 48000
                frame.pts = start
                for packet in audio.encode(frame):
                    container.mux(packet)
            for packet in audio.encode():
                container.mux(packet)
    return out.getvalue()


MP4 = make_video()
WEBM = make_video("webm", "libvpx")


def dominant(jpeg: bytes) -> tuple[int, int, int]:
    from PIL import Image

    return Image.open(io.BytesIO(jpeg)).convert("RGB").resize((1, 1)).getpixel((0, 0))


def close(color, expected) -> bool:
    return all(abs(a - b) < 60 for a, b in zip(color, expected, strict=True))


async def upload_video(client, data=MP4, name="couleurs.mp4", provider_id=None):
    payload = {"filename": name, "data_base64": base64.b64encode(data).decode()}
    if provider_id is not None:
        payload |= {"provider_id": provider_id, "model": "fake-echo"}
    return await client.post("/api/attachments", json=payload)


async def model_reads(admin_client, pid, **flags):
    await admin_client.put(
        "/api/admin/model-settings", json={"provider_id": pid, "model_id": "fake-echo", **flags}
    )


# --- reading videos -----------------------------------------------------------------------


def test_containers_are_recognised_from_their_content():
    assert detect_container(MP4) == "video/mp4"
    assert detect_container(WEBM) == "video/webm"
    assert detect_container(b"\x00\x00\x00\x14ftypqt  " + bytes(20)) == "video/quicktime"
    assert detect_container(b"\x1a\x45\xdf\xa3\x01\x00matroska") == "video/x-matroska"
    assert detect_container(b"\x00\x00\x00\x20ftypM4A " + bytes(20)) is None  # sound only (29d)
    assert detect_container(b"bonjour") is None


def test_probe_and_still_images_in_order():
    found = probe(MP4)
    assert found.has_video and found.has_audio and 2.5 < found.duration < 3.6
    frames = extract_frames(MP4, 3)
    assert [round(f.seconds, 1) for f in frames] == [0.5, 1.5, 2.5]
    assert [
        close(dominant(f.jpeg), c) for f, c in zip(frames, (RED, GREEN, BLUE), strict=True)
    ] == [True] * 3
    assert len(extract_frames(WEBM, 8)) == 8
    assert len(extract_frames(MP4, 100)) == 30  # at most 32, and never more than the video has


def test_broken_videos_are_refused():
    with pytest.raises(VideoError, match="abîmée ou illisible"):
        probe(MP4[:200])


def test_timestamps():
    assert [timestamp(s) for s in (0.9, 5, 62.7, 3723)] == ["0:00", "0:05", "1:02", "1:02:03"]


# --- upload -----------------------------------------------------------------------------------


async def test_a_video_keeps_its_images_and_its_sound_transcript(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    assert (await admin_client.put("/api/admin/video", json={"frames": 3})).status_code == 200
    response = await upload_video(admin_client, provider_id=pid)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["mime_type"] == "video/mp4" and body["frames"] == 3 and body["tokens"] > 0
    served = await admin_client.get(f"/api/attachments/{body['id']}")
    assert served.headers["content-type"] == "video/mp4" and served.content == MP4
    first = await admin_client.get(f"/api/attachments/{body['id']}/frames/1")
    assert first.headers["content-type"] == "image/jpeg" and close(dominant(first.content), RED)
    assert (await admin_client.get(f"/api/attachments/{body['id']}/frames/4")).status_code == 404


async def test_frames_are_private(admin_client, user_client):
    body = (await upload_video(admin_client)).json()
    response = await user_client.get(f"/api/attachments/{body['id']}/frames/1")
    assert response.status_code == 404


async def test_a_silent_video_and_transcription_off(app, admin_client):
    await admin_client.put("/api/admin/transcription", json={"engine": "off"})
    body = (await upload_video(admin_client, make_video(sound=False), "muet.mp4")).json()
    assert body["frames"] == 8 and body["tokens"] is None
    body = (await upload_video(admin_client, MP4)).json()  # off: the sound is simply left out
    assert body["tokens"] is None


async def test_a_webm_with_only_sound_is_a_recording(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    voice = make_video("webm", "libvpx", colors=(), sound=True)
    import av

    with av.open(io.BytesIO(voice)) as container:
        assert not container.streams.video
    body = (await upload_video(admin_client, voice, "vocal.webm", pid)).json()
    assert body["mime_type"] == "audio/webm" and body["frames"] is None
    assert body["tokens"] > 0


async def test_settings(admin_client, user_client):
    assert (await admin_client.get("/api/admin/video")).json() == {
        "frames": 8,
        "media_history": "last",  # step 29f
    }
    for frames in (0, 33):
        assert (
            await admin_client.put("/api/admin/video", json={"frames": frames})
        ).status_code == 422
    assert (await user_client.get("/api/admin/video")).status_code == 403


# --- what the model receives --------------------------------------------------------------------


async def test_a_model_that_sees_videos_gets_the_video(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    await model_reads(admin_client, pid, supports_video=True, supports_vision=True)
    video = (await upload_video(admin_client, provider_id=pid)).json()["id"]
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "#video", pid, [video])
    assert answer_text(response) == "Vidéos reçues : 1 (video/mp4)."
    parts = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]["content"]
    assert [p["type"] for p in parts] == ["text", "video_url"]
    assert parts[0]["text"].startswith("Vidéo jointe : couleurs.mp4\n\n")
    assert "Transcription du son de la vidéo jointe : couleurs.mp4" in parts[0]["text"]


async def test_a_model_that_sees_images_gets_the_still_images(app, admin_client):
    pid = add_provider(app)
    await admin_client.put("/api/admin/video", json={"frames": 3})
    await model_reads(admin_client, pid, supports_vision=True)
    video = (await upload_video(admin_client, WEBM, "couleurs.webm", pid)).json()["id"]
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "#image", pid, [video])
    assert answer_text(response) == "Images reçues : 3 (image/jpeg, image/jpeg, image/jpeg)."
    parts = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]["content"]
    assert parts[0]["text"] == (
        "Vidéo jointe : couleurs.webm — 3 images extraites, dans l'ordre, à 0:00, 0:01, 0:02"
        "\n\n#image"
    )
    colors = [dominant(base64.b64decode(p["image_url"]["url"].split(",")[1])) for p in parts[1:]]
    assert [close(c, e) for c, e in zip(colors, (RED, GREEN, BLUE), strict=True)] == [True] * 3


async def test_a_webm_goes_as_images_even_to_a_video_model(app, admin_client):
    """Only MP4 was checked with a real server reading videos."""
    pid = add_provider(app)
    await model_reads(admin_client, pid, supports_video=True, supports_vision=True)
    video = (await upload_video(admin_client, WEBM, "c.webm", pid)).json()["id"]
    conversation = await new_conversation(admin_client)
    await send(admin_client, conversation, "Décris", pid, [video])
    parts = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]["content"]
    assert {p["type"] for p in parts} == {"text", "image_url"}


async def test_a_model_that_sees_nothing_gets_the_transcript_and_a_note(app, admin_client):
    pid = add_provider(app)
    await use_api(admin_client)
    video = (await upload_video(admin_client, provider_id=pid)).json()["id"]
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "Résume", pid, [video])
    assert "files_truncated" not in dict(parse_sse(response.text))
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]["content"]
    assert isinstance(sent, str)
    assert sent.startswith("Vidéo jointe : couleurs.mp4 (ce modèle ne voit pas ses images)\n\n")
    assert "Transcription factice (fr) de couleurs.mp4" in sent
    assert sent.endswith("Résume")
