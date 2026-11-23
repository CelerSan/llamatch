"""Step 29f: what a native video costs a model, measured on its server (the fake LLM counts
video tokens like the developer's llama-server: (width ÷ 32) × (height ÷ 32) + 8 a second)."""

import pytest

from llamatch.video_cost import VideoCost
from tests.test_attachments import new_conversation, send
from tests.test_chat import add_provider, parse_sse
from tests.test_video import make_video, model_reads, upload_video

MEASURE = "/api/admin/model-settings/video-cost"


def fake_rule(seconds: int, width: int, height: int) -> int:
    return min(seconds * (round(width / 32) * round(height / 32) + 8), 11_960)


async def measure(admin_client, pid, model="fake-echo"):
    return await admin_client.post(MEASURE, json={"provider_id": pid, "model_id": model})


async def test_the_measure_finds_the_servers_rule(app, admin_client):
    pid = add_provider(app)
    response = await measure(admin_client, pid)
    assert response.status_code == 200, response.text
    body = response.json()
    # Exact on the two test videos (320×240 and 1280×720), close in between.
    rule = VideoCost(body["per_pixel"], body["per_second"], body["measured_at"], body["max_tokens"])
    assert body["max_tokens"] == 11_960  # the cap was found with the long test video
    assert rule.estimate(30, 1280, 720) == 11_960
    assert rule.estimate(60, 320, 240) == pytest.approx(fake_rule(60, 320, 240), rel=0.05)
    assert rule.estimate(2, 320, 240) == pytest.approx(fake_rule(2, 320, 240), abs=1)
    assert rule.estimate(2, 1280, 720) == pytest.approx(fake_rule(2, 1280, 720), abs=1)
    assert rule.estimate(10, 640, 360) == pytest.approx(fake_rule(10, 640, 360), rel=0.05)
    assert body["ten_seconds_720p"] == rule.estimate(10, 1280, 720)
    # Given with the model to the interface.
    models = (await admin_client.get("/api/models")).json()
    echo = next(m for m in models if m["model_id"] == "fake-echo")
    assert echo["video_cost"]["per_pixel"] == body["per_pixel"]
    slow = next(m for m in models if m["model_id"] == "fake-slow")
    assert slow["video_cost"] is None  # measured per model
    audit = (await admin_client.get("/api/admin/audit")).json()
    assert audit[0]["action"] == "model_settings.video_cost_measured"


async def test_measure_again_replaces_the_rule(app, admin_client):
    pid = add_provider(app)
    first = (await measure(admin_client, pid)).json()
    second = (await measure(admin_client, pid)).json()
    assert second["per_pixel"] == first["per_pixel"]
    assert second["measured_at"] >= first["measured_at"]


async def test_measure_errors_are_explained(app, admin_client, user_client):
    unreachable = add_provider(app, name="Ailleurs", base_url="http://unreachable/v1")
    response = await measure(admin_client, unreachable)
    assert response.status_code == 502
    assert response.json()["detail"].startswith("La mesure a échoué : ")
    assert (await measure(admin_client, 999)).status_code == 422
    assert (await measure(user_client, unreachable)).status_code == 403


async def test_a_measured_video_counts_in_the_context(app, admin_client):
    """With the measured rule, a long 720p video leaves less room for files and old messages
    than the old fixed guess (8 000 tokens)."""
    pid = add_provider(app)
    await model_reads(admin_client, pid, supports_video=True)
    await admin_client.put(
        "/api/admin/model-settings",
        json={
            "provider_id": pid,
            "model_id": "fake-echo",
            "supports_video": True,
            "max_context": 30_000,
        },
    )
    await measure(admin_client, pid)
    video = make_video(colors=[(200, 0, 0)] * 2, seconds=8, sound=False)  # 16 s
    import io

    import av

    with av.open(io.BytesIO(video)) as container:
        assert container.streams.video[0].width == 64
    # 64×48: tiny, about 14 tokens a second → much less than 8 000.
    body = (await upload_video(admin_client, video, "court.mp4", pid)).json()
    assert body["duration"] == pytest.approx(16, abs=0.5) and (body["width"], body["height"]) == (
        64,
        48,
    )
    note = (
        await admin_client.post(
            "/api/attachments",
            json={
                "filename": "long.txt",
                "data_base64": __import__("base64").b64encode(b"x" * 100_000).decode(),
            },
        )
    ).json()["id"]
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "Lis", pid, [body["id"], note])
    # 30 000 − 4 096 for the answer − the video (16 s × 12 ≈ 200) − the question ≈ 25 600
    # tokens left: the 25 000-token file fits whole. With the old guess of 8 000 tokens for a
    # video, only ≈ 17 900 would have been left and it would have been cut.
    assert "files_truncated" not in dict(parse_sse(response.text))


async def test_without_a_measure_the_old_guess_is_used(app, admin_client):
    pid = add_provider(app)
    await admin_client.put(
        "/api/admin/model-settings",
        json={
            "provider_id": pid,
            "model_id": "fake-echo",
            "supports_video": True,
            "max_context": 30_000,
        },
    )
    video = (await upload_video(admin_client, provider_id=pid)).json()["id"]
    note = (
        await admin_client.post(
            "/api/attachments",
            json={
                "filename": "long.txt",
                "data_base64": __import__("base64").b64encode(b"x" * 120_000).decode(),
            },
        )
    ).json()["id"]
    conversation = await new_conversation(admin_client)
    response = await send(admin_client, conversation, "Lis", pid, [video, note])
    cut = dict(parse_sse(response.text))["files_truncated"]["files"][0]
    assert 17_000 < cut["kept_tokens"] < 18_000  # 30 000 − 4 096 − 8 000 − the rest
