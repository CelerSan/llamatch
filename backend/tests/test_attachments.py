"""Step 29: images sent with messages (vision)."""

import base64
import io
import json
from datetime import timedelta
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from sqlmodel import Session, select

from llamatch.attachments import remove_unused_files, uploads_dir
from llamatch.config import get_settings
from llamatch.models import Attachment, utc_now
from tests.test_chat import add_provider, parse_sse


def make_image(fmt: str, size=(32, 24), color=(200, 30, 30), **save) -> bytes:
    """A real little image (Pillow), so that it decodes like a photo would."""
    from PIL import Image

    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, fmt, **save)
    return out.getvalue()


PNG = make_image("PNG")
JPEG = make_image("JPEG")
GIF = make_image("GIF")
WEBP = make_image("WEBP")


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


async def upload(client, data: bytes, name="photo.png", as_data_url=False):
    payload = f"data:image/png;base64,{b64(data)}" if as_data_url else b64(data)
    return await client.post("/api/attachments", json={"filename": name, "data_base64": payload})


async def send(client, conversation_id, content, provider_id, ids=(), model="fake-echo"):
    return await client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={
            "content": content,
            "provider_id": provider_id,
            "model": model,
            "attachment_ids": list(ids),
        },
    )


async def new_conversation(client) -> str:
    return (await client.post("/api/conversations", json={"title": "Images"})).json()["id"]


# --- upload ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("data", "mime"),
    [(PNG, "image/png"), (JPEG, "image/jpeg"), (GIF, "image/gif"), (WEBP, "image/webp")],
)
async def test_upload_and_read_back(user_client, data, mime):
    response = await upload(user_client, data, "../../vacances.img")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["mime_type"] == mime
    assert body["filename"] == "vacances.img"  # no folder ever kept
    image = await user_client.get(f"/api/attachments/{body['id']}")
    assert image.status_code == 200
    assert image.headers["content-type"] == mime
    assert image.content.startswith(data[:4])  # same type (re-encoded without metadata)
    assert body["size"] == len(image.content)


async def test_a_data_url_is_accepted(user_client):
    assert (await upload(user_client, PNG, as_data_url=True)).status_code == 201


@pytest.mark.parametrize(
    ("data", "detail"),
    [
        # Since step 29c a PDF is read as a PDF: this one is not a real one.
        (b"%PDF-1.7 pas une image", "Le PDF est abîmé ou illisible."),
        (
            b"MZ\x90\x00 programme",
            "Type de fichier non pris en charge : images (PNG, JPEG, WebP, GIF), PDF, "
            "Word (.docx), PowerPoint (.pptx), fichiers texte ou code seulement.",
        ),
    ],
)
async def test_other_types_are_refused_whatever_the_name(user_client, data, detail):
    response = await upload(user_client, data, "deguise.png")
    assert response.status_code == 422
    assert response.json()["detail"] == detail


async def test_text_disguised_as_an_image_is_never_an_image(user_client):
    """Since step 29b a text file is accepted, but as text: never served as an image or as
    a page the browser would run."""
    response = await upload(user_client, b"<svg onload=alert(1)></svg>", "deguise.png")
    assert response.status_code == 201
    assert response.json()["mime_type"] == "text/plain"
    served = await user_client.get(f"/api/attachments/{response.json()['id']}")
    assert served.headers["content-type"] == "text/plain; charset=utf-8"


async def test_too_big_or_unreadable_files_are_refused(user_client, monkeypatch):
    monkeypatch.setenv("LLAMATCH_MAX_UPLOAD_MB", "1")
    get_settings.cache_clear()
    big = PNG + b"\x00" * (1024 * 1024)
    response = await upload(user_client, big)
    assert response.status_code == 422
    assert response.json()["detail"] == "Le fichier dépasse la taille maximale (1 Mo)."
    broken = await user_client.post(
        "/api/attachments", json={"filename": "x.png", "data_base64": "pas du base64 !"}
    )
    assert broken.json()["detail"] == "Le fichier envoyé est illisible."


async def test_images_are_private(user_client, other_user_client):
    image = (await upload(user_client, PNG)).json()["id"]
    response = await other_user_client.get(f"/api/attachments/{image}")
    assert response.status_code == 404
    assert response.json()["detail"] == "Fichier introuvable."


# --- sending -----------------------------------------------------------------------


async def test_images_reach_the_model_in_the_openai_format(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    ids = [(await upload(user_client, data)).json()["id"] for data in (PNG, JPEG)]
    response = await send(user_client, conversation, "#image Que vois-tu ?", pid, ids)
    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    text = "".join(d["text"] for n, d in events if n == "content_delta")
    assert text == "Images reçues : 2 (image/png, image/jpeg)."

    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    stored = [(await user_client.get(f"/api/attachments/{i}")).content for i in ids]
    assert sent["role"] == "user"
    assert sent["content"] == [
        {"type": "text", "text": "#image Que vois-tu ?"},
        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64(stored[0])}"}},
        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64(stored[1])}"}},
    ]

    # Shown in the history, and sent again with the next messages.
    body = (await user_client.get(f"/api/conversations/{conversation}")).json()
    question = body["messages"][0]
    assert [(a["id"], a["mime_type"]) for a in question["attachments"]] == [
        (ids[0], "image/png"),
        (ids[1], "image/jpeg"),
    ]
    assert body["messages"][1]["attachments"] == []
    await send(user_client, conversation, "et ensuite ?", pid)
    history = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert isinstance(history[0]["content"], list)
    assert history[-1]["content"] == "et ensuite ?"


async def test_a_message_can_be_only_images(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    image = (await upload(user_client, GIF)).json()["id"]
    response = await send(user_client, conversation, "", pid, [image])
    assert response.status_code == 200
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    assert sent["content"] == [
        {"type": "image_url", "image_url": {"url": f"data:image/gif;base64,{b64(GIF)}"}}
    ]
    empty = await send(user_client, conversation, "  ", pid)
    assert empty.status_code == 422
    assert "Le message est vide." in empty.json()["detail"][0]["msg"]


async def test_an_image_is_sent_once_and_only_by_its_owner(app, user_client, other_user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    image = (await upload(user_client, PNG)).json()["id"]
    assert (await send(user_client, conversation, "une", pid, [image])).status_code == 200
    again = await send(user_client, conversation, "encore", pid, [image])
    assert again.status_code == 422
    assert again.json()["detail"] == "Fichier introuvable ou déjà envoyé."

    bobs = await new_conversation(other_user_client)
    alices_image = (await upload(user_client, JPEG)).json()["id"]
    stolen = await send(other_user_client, bobs, "à moi ?", pid, [alices_image])
    assert stolen.status_code == 422


async def test_an_edited_question_keeps_its_files(app, user_client, other_user_client):
    """U09: the new version has a copy of the files; the old one still has its own."""
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    url = f"/api/conversations/{conversation}"
    image = (await upload(user_client, PNG)).json()["id"]
    await send(user_client, conversation, "regarde", pid, [image])
    first = (await user_client.get(url)).json()["messages"][0]

    async def send_at(parent_id, ids):
        body = {"content": "mieux", "provider_id": pid, "model": "fake-echo"}
        body |= {"parent_id": parent_id, "attachment_ids": ids}
        return await user_client.post(f"{url}/messages", json=body)

    assert (await send_at(first["parent_id"], [image])).status_code == 200
    edited = (await user_client.get(url)).json()["messages"]
    assert edited[0]["content"] == "mieux"
    (kept,) = edited[0]["attachments"]
    assert kept["id"] != image
    assert kept["filename"] == first["attachments"][0]["filename"]
    assert (await user_client.get(f"/api/attachments/{kept['id']}")).content
    old = (await user_client.patch(url, json={"current_leaf_id": first["id"]})).json()
    assert [a["id"] for a in old["messages"][0]["attachments"]] == [image]

    # Only between versions of the same question: not further down, nor in another conversation.
    assert (await send_at(edited[1]["id"], [image])).status_code == 422
    elsewhere = await new_conversation(user_client)
    refused = await send(user_client, elsewhere, "ici", pid, [image])
    assert refused.status_code == 422
    assert (await other_user_client.get(f"/api/attachments/{kept['id']}")).status_code == 404


async def test_no_more_than_eight_images(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    response = await send(user_client, conversation, "trop", pid, list(range(1, 10)))
    assert response.status_code == 422
    assert "8 fichiers au maximum par message." in response.json()["detail"][0]["msg"]


# --- files, copies and export --------------------------------------------------------


def files_of(user_dir: Path) -> list[str]:
    return sorted(p.name for p in user_dir.iterdir()) if user_dir.is_dir() else []


async def test_deleting_a_conversation_deletes_its_images_but_not_a_copys(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    image = (await upload(user_client, PNG)).json()
    events = parse_sse((await send(user_client, conversation, "regarde", pid, [image["id"]])).text)
    with Session(app.state.engine) as s:
        user_dir = uploads_dir() / str(s.get(Attachment, image["id"]).user_id)
    assert len(files_of(user_dir)) == 1

    copy = (
        await user_client.post(
            f"/api/conversations/{conversation}/duplicate", json={"message_id": events[0][1]["id"]}
        )
    ).json()
    assert len(copy["messages"][0]["attachments"]) == 1
    await user_client.delete(f"/api/conversations/{conversation}")
    assert len(files_of(user_dir)) == 1  # still used by the copy
    copied = copy["messages"][0]["attachments"][0]["id"]
    assert (await user_client.get(f"/api/attachments/{copied}")).status_code == 200

    await user_client.delete(f"/api/conversations/{copy['id']}")
    assert files_of(user_dir) == []


async def test_unsent_uploads_are_forgotten_after_a_day(app, user_client):
    recent = (await upload(user_client, PNG)).json()["id"]
    old = (await upload(user_client, JPEG)).json()["id"]
    with Session(app.state.engine) as s:
        row = s.get(Attachment, old)
        row.created_at = utc_now() - timedelta(hours=25)
        s.add(row)
        s.commit()
        assert remove_unused_files(s) == 1
        assert [a.id for a in s.exec(select(Attachment)).all()] == [recent]


async def test_export_includes_the_images(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    image = (await upload(user_client, PNG, "chat.png")).json()["id"]
    await send(user_client, conversation, "mon chat", pid, [image])
    data = (await user_client.get(f"/api/conversations/{conversation}/export")).json()
    schema = json.loads(
        (Path(__file__).parents[1] / "llamatch/schemas/export-v3.schema.json").read_text()
    )
    Draft202012Validator(schema).validate(data)
    question, answer = data["messages"]
    stored = (await user_client.get(f"/api/attachments/{image}")).content  # cleaned image
    assert question["attachments"] == [
        {
            "filename": "chat.png",
            "mime_type": "image/png",
            "size": len(stored),
            "data_base64": b64(stored),
        }
    ]
    assert "attachments" not in answer  # only messages with images have the field
    markdown = (await user_client.get(f"/api/conversations/{conversation}/export?format=md")).text
    assert "_(image jointe : chat.png)_" in markdown


async def test_vision_flag_in_the_model_list(app, admin_client):
    pid = add_provider(app)
    await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-thinker", "supports_vision": True},
    )
    models = {
        m["model_id"]: m["supports_vision"] for m in (await admin_client.get("/api/models")).json()
    }
    assert models["fake-thinker"] is True
    assert models["fake-echo"] is False


# --- cleaning (Pillow) ------------------------------------------------------------


async def test_metadata_and_gps_position_are_removed_orientation_applied(user_client):
    from PIL import Image
    from PIL.TiffImagePlugin import IFDRational

    exif = Image.Exif()
    exif[0x0112] = 6  # orientation: turned 90° (a phone held upright)
    exif[0x010F] = "Fabricant"
    gps = exif.get_ifd(0x8825)  # GPS position
    gps[1] = "N"
    gps[2] = (IFDRational(48, 1), IFDRational(51, 1), IFDRational(30, 1))
    photo = make_image("JPEG", size=(40, 20), exif=exif.tobytes())
    with Image.open(io.BytesIO(photo)) as original:
        assert original.getexif()[0x0112] == 6
        assert original.getexif().get_ifd(0x8825)  # the test photo really has a position

    body = (await upload(user_client, photo, "photo.jpg")).json()
    stored = (await user_client.get(f"/api/attachments/{body['id']}")).content
    with Image.open(io.BytesIO(stored)) as cleaned:
        assert len(cleaned.getexif()) == 0  # no EXIF, no GPS
        assert cleaned.size == (20, 40)  # turned the right way


async def test_big_photos_are_reduced(user_client, monkeypatch):
    from PIL import Image

    monkeypatch.setenv("LLAMATCH_MAX_IMAGE_SIDE", "100")
    get_settings.cache_clear()
    body = (await upload(user_client, make_image("PNG", size=(400, 200)))).json()
    stored = (await user_client.get(f"/api/attachments/{body['id']}")).content
    with Image.open(io.BytesIO(stored)) as reduced:
        assert reduced.size == (100, 50)


async def test_a_broken_image_is_refused(user_client):
    response = await upload(user_client, b"\x89PNG\r\n\x1a\n" + b"\x00" * 40, "casse.png")
    assert response.status_code == 422
    assert response.json()["detail"] == "L'image est abîmée ou illisible."


async def test_animated_gifs_are_kept_as_they_are(user_client):
    from PIL import Image

    frames = [Image.new("RGB", (10, 10), c) for c in ((255, 0, 0), (0, 255, 0))]
    out = io.BytesIO()
    frames[0].save(out, "GIF", save_all=True, append_images=frames[1:], duration=100, loop=0)
    body = (await upload(user_client, out.getvalue(), "anim.gif")).json()
    stored = (await user_client.get(f"/api/attachments/{body['id']}")).content
    assert stored == out.getvalue()
