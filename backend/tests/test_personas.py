"""Step 42: personas — CRUD, picture, isolation, what is sent to the model, default persona of
a workspace."""

import base64
import io

import pytest
from PIL import Image
from sqlmodel import Session, select

from llamatch.models import ModelAccess, Persona, Provider, Workspace
from llamatch.personas import avatars_dir
from tests.test_chat import add_provider, alice, chat_events  # noqa: F401 - fixture
from tests.test_conversations import by_public_id
from tests.test_workspaces import create as create_workspace
from tests.test_workspaces import new_chat

URL = "/api/personas"
WORKSPACES = "/api/workspaces"


def picture(kind="PNG", size=(640, 320), **options) -> str:
    out = io.BytesIO()
    Image.new("RGB", size, "teal").save(out, kind, **options)
    return base64.b64encode(out.getvalue()).decode()


async def create(client, pid: int, name="Prof de maths", **fields) -> dict:
    body = {"name": name, "provider_id": pid, "model": "fake-echo", **fields}
    response = await client.post(URL, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def last_request(app) -> dict:
    return app.state.model_catalog.transport.chat_requests[-1]


def system_prompt(app) -> str | None:
    first = last_request(app)["messages"][0]
    return first["content"] if first["role"] == "system" else None


# --- CRUD --------------------------------------------------------------------------------


async def test_create_read_update_delete(app, user_client):
    pid = add_provider(app)
    made = await create(
        user_client, pid, " Prof ", system_prompt=" Explique. ", temperature=0.3, max_tokens=500
    )
    assert len(made["id"]) == 12 and made["name"] == "Prof"
    assert made["system_prompt"] == "Explique." and made["avatar_url"] is None
    assert (made["temperature"], made["top_p"], made["max_tokens"]) == (0.3, None, 500)
    assert (made["provider_id"], made["provider_name"]) == (pid, "Faux")
    assert made["available"] is True and made["workspace_id"] is None

    await create(user_client, pid, "avocat")
    listed = (await user_client.get(URL)).json()
    assert [p["name"] for p in listed] == ["avocat", "Prof"]

    body = {"name": "Prof de physique", "provider_id": pid, "model": "fake-thinker"}
    changed = (await user_client.put(f"{URL}/{made['id']}", json=body)).json()
    assert (changed["name"], changed["model"]) == ("Prof de physique", "fake-thinker")
    assert changed["system_prompt"] is None and changed["temperature"] is None
    assert (await user_client.get(f"{URL}/{made['id']}")).json() == changed

    assert (await user_client.delete(f"{URL}/{made['id']}")).status_code == 204
    assert (await user_client.get(f"{URL}/{made['id']}")).status_code == 404


@pytest.mark.parametrize(
    "fields",
    [
        {"name": "  "},
        {"name": "x" * 101},
        {"model": " "},
        {"temperature": 3},
        {"top_p": 0},
        {"max_tokens": 0},
        {"system_prompt": "x" * 20_001},
        {"provider_id": 999},
    ],
)
async def test_invalid_values_are_refused(app, user_client, fields):
    body = {"name": "Prof", "provider_id": add_provider(app), "model": "fake-echo", **fields}
    assert (await user_client.post(URL, json=body)).status_code == 422


async def test_the_model_must_be_allowed_to_the_user(app, user_client, admin_client):
    pid = add_provider(app)
    with Session(app.state.engine) as s:
        s.add(ModelAccess(provider_id=pid, model_id="fake-echo", visibility="admins"))
        s.commit()
    body = {"name": "Prof", "provider_id": pid, "model": "fake-echo"}
    assert (await user_client.post(URL, json=body)).status_code == 403
    assert (await admin_client.post(URL, json=body)).status_code == 201


async def test_a_persona_of_another_user_is_404(app, user_client, admin_client):
    pid = add_provider(app)
    theirs = await create(admin_client, pid)
    url = f"{URL}/{theirs['id']}"
    body = {"name": "Volée", "provider_id": pid, "model": "fake-echo"}
    assert (await user_client.get(url)).status_code == 404
    assert (await user_client.put(url, json=body)).status_code == 404
    assert (await user_client.delete(url)).status_code == 404
    for call in (
        user_client.get(f"{url}/avatar"),
        user_client.put(f"{url}/avatar", json={"data_base64": picture()}),
        user_client.delete(f"{url}/avatar"),
    ):
        assert (await call).status_code == 404
    assert (await user_client.get(URL)).json() == []
    # Nor used in a message, nor made a default.
    chat = await new_chat(user_client, "Essai")
    sent = await user_client.post(
        f"/api/conversations/{chat['id']}/messages",
        json={**body, "content": "bonjour", "persona_id": theirs["id"]},
    )
    assert sent.status_code == 404
    mine = (await user_client.get(WORKSPACES)).json()[0]["id"]
    patched = await user_client.patch(
        f"{WORKSPACES}/{mine}", json={"default_persona_id": theirs["id"]}
    )
    assert patched.status_code == 404
    # Nor put in someone else's workspace.
    foreign = (await admin_client.get(WORKSPACES)).json()[0]["id"]
    refused = await user_client.post(URL, json={**body, "workspace_id": foreign})
    assert refused.status_code == 404


async def test_logged_out(client):
    assert (await client.get(URL)).status_code == 401


# --- picture -----------------------------------------------------------------------------


@pytest.mark.parametrize("kind", ["PNG", "JPEG", "WEBP"])
async def test_the_picture_is_cropped_and_served_to_its_owner(app, user_client, kind):
    made = await create(user_client, add_provider(app))
    url = f"{URL}/{made['id']}/avatar"
    assert (await user_client.get(url)).status_code == 404
    saved = await user_client.put(url, json={"data_base64": picture(kind)})
    assert saved.status_code == 200, saved.text
    served = await user_client.get(saved.json()["avatar_url"])
    assert served.headers["content-type"] == "image/webp"
    with Image.open(io.BytesIO(served.content)) as image:
        assert image.size == (256, 256)

    again = (await user_client.put(url, json={"data_base64": picture(kind)})).json()
    assert again["avatar_url"] != saved.json()["avatar_url"]
    assert len(list(avatars_dir().iterdir())) == 1  # the old one is gone
    assert (await user_client.delete(url)).json()["avatar_url"] is None
    assert list(avatars_dir().iterdir()) == []


async def test_the_picture_loses_its_metadata(app, user_client):
    made = await create(user_client, add_provider(app))
    exif = Image.Exif()
    exif[0x010E] = "adresse secrète"
    url = f"{URL}/{made['id']}/avatar"
    await user_client.put(url, json={"data_base64": picture("JPEG", exif=exif)})
    assert b"secr" not in (await user_client.get(url)).content


async def test_bad_pictures_are_refused(app, user_client, monkeypatch):
    made = await create(user_client, add_provider(app))
    url = f"{URL}/{made['id']}/avatar"
    svg = base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'/>").decode()
    broken = base64.b64encode(b"\x89PNG\r\n\x1a\nnope").decode()
    for data in (svg, broken, picture("GIF"), "@@@", ""):
        assert (await user_client.put(url, json={"data_base64": data})).status_code == 422
    monkeypatch.setattr("llamatch.personas.check_size", _too_big)
    assert (await user_client.put(url, json={"data_base64": picture()})).status_code == 422
    assert (await user_client.get(f"{URL}/{made['id']}")).json()["avatar_url"] is None


def _too_big(data: bytes) -> None:
    from llamatch.attachments import AttachmentError

    raise AttachmentError("trop gros")


async def test_pictures_go_with_the_persona_the_workspace_or_the_account(
    app, user_client, admin_client
):
    pid = add_provider(app)
    code = await create_workspace(user_client)
    alone = await create(user_client, pid, "Seule")
    inside = await create(user_client, pid, "Dedans", workspace_id=code["id"])
    kept = await create(user_client, pid, "Gardée")
    for persona in (alone, inside, kept):
        await user_client.put(
            f"{URL}/{persona['id']}/avatar", json={"data_base64": picture(size=(8, 8))}
        )
    assert len(list(avatars_dir().iterdir())) == 3
    await user_client.delete(f"{URL}/{alone['id']}")
    assert len(list(avatars_dir().iterdir())) == 2
    await user_client.delete(f"{WORKSPACES}/{code['id']}", params={"confirm": True})
    assert len(list(avatars_dir().iterdir())) == 1
    assert [p["name"] for p in (await user_client.get(URL)).json()] == ["Gardée"]
    users = (await admin_client.get("/api/admin/users")).json()
    target = next(u["id"] for u in users if u["username"] == "alice")
    assert (await admin_client.delete(f"/api/admin/users/{target}")).status_code == 204
    assert list(avatars_dir().iterdir()) == []


# --- in the chat -------------------------------------------------------------------------


async def test_the_request_uses_the_model_settings_and_prompt_of_the_persona(app, alice):  # noqa: F811
    pid = add_provider(app)
    code = await create_workspace(alice, instructions="En français.")
    await alice.put(
        "/api/model-settings",
        json={
            "provider_id": pid,
            "model_id": "fake-thinker",
            "temperature": 1.5,
            "system_prompt": "Sois poli.",
        },
    )
    prof = await create(
        alice,
        pid,
        model="fake-thinker",
        system_prompt="Explique simplement.",
        temperature=0.2,
        top_p=0.8,
        max_tokens=300,
    )
    chat = await new_chat(alice, "Essai", code["id"])
    # The model of the request is not the persona's: the persona decides.
    events = await chat_events(alice, chat["id"], "bonjour", pid, persona_id=prof["id"])
    sent = last_request(app)
    assert sent["model"] == "fake-thinker"
    assert (sent["temperature"], sent["top_p"], sent["max_tokens"]) == (0.2, 0.8, 300)
    # Order: model, workspace, persona.
    assert system_prompt(app) == "Sois poli.\n\nEn français.\n\nExplique simplement."
    start = dict(events)["assistant_start"]
    assert start["model"] == "fake-thinker"
    assert start["persona"] == {"id": prof["id"], "name": "Prof de maths"}

    saved = (await alice.get(f"/api/conversations/{chat['id']}")).json()
    assert saved["persona_id"] == prof["id"]
    assert saved["messages"][-1]["metadata"]["persona"] == start["persona"]

    # Omitted: the conversation keeps it; null: the model answers.
    await chat_events(alice, chat["id"], "encore", pid)
    assert last_request(app)["model"] == "fake-thinker"
    events = await chat_events(alice, chat["id"], "sans", pid, persona_id=None)
    assert last_request(app)["model"] == "fake-echo"
    assert system_prompt(app) == "En français."
    assert "persona" not in dict(events)["assistant_start"]
    saved = (await alice.get(f"/api/conversations/{chat['id']}")).json()
    assert saved["persona_id"] is None and "persona" not in saved["messages"][-1]["metadata"]


async def test_regenerating_with_a_persona_and_empty_settings(app, alice):  # noqa: F811
    pid = add_provider(app)
    prof = await create(alice, pid, model="fake-thinker")
    chat = await new_chat(alice, "Essai")
    await chat_events(alice, chat["id"], "bonjour", pid)
    with Session(app.state.engine) as s:
        answer = by_public_id(s, chat["id"]).current_leaf_id
    response = await alice.post(
        f"/api/messages/{answer}/regenerate",
        json={"provider_id": pid, "model": "fake-echo", "persona_id": prof["id"]},
    )
    assert response.status_code == 200
    sent = last_request(app)
    assert sent["model"] == "fake-thinker"
    assert "temperature" not in sent and "max_tokens" not in sent
    assert system_prompt(app) is None


async def test_a_deleted_persona_leaves_its_name_on_past_answers(app, alice):  # noqa: F811
    pid = add_provider(app)
    prof = await create(alice, pid)
    chat = await new_chat(alice, "Essai")
    await chat_events(alice, chat["id"], "bonjour", pid, persona_id=prof["id"])
    await alice.delete(f"{URL}/{prof['id']}")
    saved = (await alice.get(f"/api/conversations/{chat['id']}")).json()
    assert saved["persona_id"] is None
    assert saved["messages"][-1]["metadata"]["persona"]["name"] == "Prof de maths"
    await chat_events(alice, chat["id"], "encore", pid)  # the model goes on alone


async def test_a_persona_whose_provider_is_gone_is_unavailable(app, user_client):
    pid = add_provider(app)
    prof = await create(user_client, pid)
    chat = await new_chat(user_client, "Essai")
    with Session(app.state.engine) as s:
        s.delete(s.get(Provider, pid))
        s.commit()
    other = add_provider(app, "Autre")
    found = (await user_client.get(f"{URL}/{prof['id']}")).json()
    assert (found["available"], found["provider_id"]) == (False, None)
    sent = await user_client.post(
        f"/api/conversations/{chat['id']}/messages",
        json={
            "content": "bonjour",
            "provider_id": other,
            "model": "fake-echo",
            "persona_id": prof["id"],
        },
    )
    assert sent.status_code == 422


async def test_a_disabled_provider_still_lets_the_persona_be_renamed(app, user_client):
    pid = add_provider(app)
    prof = await create(user_client, pid)
    with Session(app.state.engine) as s:
        provider = s.get(Provider, pid)
        provider.enabled = False
        s.add(provider)
        s.commit()
    body = {"name": "Renommée", "provider_id": pid, "model": "fake-echo"}
    renamed = await user_client.put(f"{URL}/{prof['id']}", json=body)
    assert renamed.status_code == 200 and renamed.json()["available"] is False


# --- workspaces --------------------------------------------------------------------------


async def test_the_default_persona_answers_in_new_conversations(app, alice):  # noqa: F811
    pid = add_provider(app)
    prof = await create(alice, pid, model="fake-thinker", system_prompt="Explique.")
    code = await create_workspace(alice)
    before = await new_chat(alice, "Avant", code["id"])
    saved = await alice.patch(f"{WORKSPACES}/{code['id']}", json={"default_persona_id": prof["id"]})
    assert saved.json()["default_persona_id"] == prof["id"]
    after = await new_chat(alice, "Après", code["id"])
    assert after["persona_id"] == prof["id"]
    await chat_events(alice, after["id"], "bonjour", pid)
    assert last_request(app)["model"] == "fake-thinker" and system_prompt(app) == "Explique."
    old = (await alice.get(f"/api/conversations/{before['id']}")).json()
    assert old["persona_id"] is None
    assert (await new_chat(alice, "Ailleurs"))["persona_id"] is None
    # Deleted: no default any more, even for a persona created next (same internal number).
    await alice.delete(f"{URL}/{prof['id']}")
    await create(alice, pid, "Suivante")
    assert (await alice.get(f"{WORKSPACES}/{code['id']}")).json()["default_persona_id"] is None
    with Session(app.state.engine) as s:
        assert set(s.exec(select(Workspace.default_persona_id)).all()) == {None}


async def test_a_persona_of_one_workspace_stays_there(app, alice):  # noqa: F811
    pid = add_provider(app)
    code = await create_workspace(alice)
    personal = (await alice.get(WORKSPACES)).json()[0]
    prof = await create(alice, pid, workspace_id=code["id"])
    assert prof["workspace_id"] == code["id"]
    refused = await alice.patch(
        f"{WORKSPACES}/{personal['id']}", json={"default_persona_id": prof["id"]}
    )
    assert refused.status_code == 422
    elsewhere = await new_chat(alice, "Ailleurs")
    sent = await alice.post(
        f"/api/conversations/{elsewhere['id']}/messages",
        json={
            "content": "a",
            "provider_id": pid,
            "model": "fake-echo",
            "persona_id": prof["id"],
        },
    )
    assert sent.status_code == 422
    # A conversation moved out goes on without it.
    inside = await new_chat(alice, "Dedans", code["id"])
    await chat_events(alice, inside["id"], "bonjour", pid, persona_id=prof["id"])
    moved = await alice.patch(
        f"/api/conversations/{inside['id']}", json={"workspace_id": personal["id"]}
    )
    assert moved.json()["persona_id"] is None
    events = await chat_events(alice, inside["id"], "encore", pid)
    assert "persona" not in dict(events)["assistant_start"]


async def test_reserving_a_persona_clears_the_other_defaults(app, user_client):
    pid = add_provider(app)
    code = await create_workspace(user_client)
    music = await create_workspace(user_client, "Musique")
    prof = await create(user_client, pid)
    for workspace in (code, music):
        await user_client.patch(
            f"{WORKSPACES}/{workspace['id']}", json={"default_persona_id": prof["id"]}
        )
    body = {
        "name": "Prof",
        "provider_id": pid,
        "model": "fake-echo",
        "workspace_id": code["id"],
    }
    await user_client.put(f"{URL}/{prof['id']}", json=body)
    found = {w["name"]: w["default_persona_id"] for w in (await user_client.get(WORKSPACES)).json()}
    assert found == {"Personnel": None, "Code": prof["id"], "Musique": None}


async def test_a_duplicate_keeps_the_persona(app, alice):  # noqa: F811
    pid = add_provider(app)
    prof = await create(alice, pid)
    chat = await new_chat(alice, "Essai")
    events = await chat_events(alice, chat["id"], "bonjour", pid, persona_id=prof["id"])
    copy = await alice.post(
        f"/api/conversations/{chat['id']}/duplicate",
        json={"message_id": dict(events)["assistant_start"]["id"]},
    )
    assert copy.json()["persona_id"] == prof["id"]


async def test_there_is_a_maximum(app, user_client, monkeypatch):
    monkeypatch.setattr("llamatch.api.personas.MAX_PERSONAS", 1)
    pid = add_provider(app)
    await create(user_client, pid)
    body = {"name": "Deux", "provider_id": pid, "model": "fake-echo"}
    assert (await user_client.post(URL, json=body)).status_code == 409
    with Session(app.state.engine) as s:
        assert len(s.exec(select(Persona)).all()) == 1
