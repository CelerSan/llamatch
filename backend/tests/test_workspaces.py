"""Step 40: workspaces — API, isolation, and shared instructions sent to the model."""

import re

import pytest
from sqlalchemy import text
from sqlmodel import Session, select

from llamatch.models import Artifact, Conversation, Message, ModelAccess, Provider, Workspace
from llamatch.workspaces import delete_workspace, user_workspaces
from tests.conftest import log_in
from tests.test_chat import (  # noqa: F401 - `alice` is a fixture
    add_provider,
    alice,
    chat_events,
)
from tests.test_conversations import by_public_id, user_id

URL = "/api/workspaces"


async def create(client, name="Code", **fields) -> dict:
    response = await client.post(URL, json={"name": name, **fields})
    assert response.status_code == 201, response.text
    return response.json()


async def new_chat(client, title: str, workspace: str | None = None) -> dict:
    response = await client.post(
        "/api/conversations", json={"title": title, "workspace_id": workspace}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def titles(client, workspace: str | None = None) -> set[str]:
    params = {"workspace_id": workspace} if workspace else {}
    response = await client.get("/api/conversations", params=params)
    assert response.status_code == 200
    return {c["title"] for c in response.json()}


# --- accounts and CRUD -------------------------------------------------------------


async def test_every_new_account_has_its_personal_workspace(admin_client, user_client):
    created = await admin_client.post(
        "/api/admin/users", json={"username": "carla", "display_name": "Carla", "role": "user"}
    )
    assert created.status_code == 201
    (mine,) = (await user_client.get(URL)).json()
    assert re.fullmatch(r"[A-Za-z0-9]{12}", mine.pop("id"))
    assert mine.pop("created_at") and mine.pop("updated_at")
    assert mine == {
        "name": "Personnel",
        "icon": "user",
        "instructions": None,
        "default_model": None,
        "default_persona_id": None,
        "switches": {
            "artifacts": True,
            "visuals": True,
            "cards": True,
            "mcp": True,
            "documents": True,
        },
        "tool_modes": {},
        "allowed_tools": None,
        "conversation_count": 0,
    }


async def test_the_first_administrator_has_one_too(app, client):
    await client.post(
        "/api/setup",
        json={
            "username": "chef",
            "display_name": "Chef",
            "password": "test-password-123",
            "setup_code": "test-setup-code",
        },
    )
    with Session(app.state.engine) as s:
        assert [w.name for w in user_workspaces(s, user_id(app, "chef"))] == ["Personnel"]


async def test_create_read_update(app, user_client):
    pid = add_provider(app)
    code = await create(
        user_client,
        "  Code  ",
        icon="code",
        instructions="  Réponds uniquement en Python.  ",
        default_model={"provider_id": pid, "model": "fake-echo"},
    )
    assert (code["name"], code["icon"]) == ("Code", "code")
    assert code["instructions"] == "Réponds uniquement en Python."
    assert code["default_model"] == {"provider_id": pid, "model": "fake-echo"}
    assert [w["name"] for w in (await user_client.get(URL)).json()] == ["Personnel", "Code"]

    url = f"{URL}/{code['id']}"
    renamed = (await user_client.patch(url, json={"name": "Python"})).json()
    assert renamed["name"] == "Python"
    assert renamed["instructions"] == code["instructions"]  # omitted: unchanged
    assert renamed["default_model"] == code["default_model"]
    emptied = await user_client.patch(url, json={"instructions": None, "default_model": None})
    assert emptied.json()["instructions"] is None and emptied.json()["default_model"] is None
    assert (await user_client.get(url)).json() == emptied.json()


@pytest.mark.parametrize(
    "fields",
    [
        {"name": "   "},
        {"name": "x" * 101},
        {"name": "Code", "icon": "<svg>"},
        {"name": "Code", "icon": ""},
        {"name": "Code", "instructions": "x" * 20_001},
        {"name": "Code", "default_model": {"provider_id": 999, "model": "fake-echo"}},
    ],
)
async def test_invalid_values_are_refused(user_client, fields):
    assert (await user_client.post(URL, json=fields)).status_code == 422
    assert len((await user_client.get(URL)).json()) == 1


async def test_a_default_model_must_be_allowed_to_the_user(app, user_client):
    pid = add_provider(app)
    with Session(app.state.engine) as s:
        s.add(ModelAccess(provider_id=pid, model_id="secret", visibility="admins"))
        s.commit()
    choice = {"provider_id": pid, "model": "secret"}
    response = await user_client.post(URL, json={"name": "X", "default_model": choice})
    assert response.status_code == 403


async def test_deleting_a_provider_only_clears_the_default_model(app, user_client):
    pid = add_provider(app)
    code = await create(user_client, default_model={"provider_id": pid, "model": "fake-echo"})
    with Session(app.state.engine) as s:
        s.delete(s.get(Provider, pid))
        s.commit()
    assert (await user_client.get(f"{URL}/{code['id']}")).json()["default_model"] is None


# --- deletion ----------------------------------------------------------------------


async def test_deleting_asks_for_a_confirmation_then_deletes_its_conversations(app, alice):  # noqa: F811
    pid = add_provider(app)
    code = await create(alice)
    kept = await new_chat(alice, "Gardée")
    lost = await new_chat(alice, "Perdue", code["id"])
    await chat_events(alice, lost["id"], "bonjour", pid)
    await alice.post(
        f"/api/conversations/{lost['id']}/artifacts",
        json={"type": "svg", "title": "Logo", "content": "<svg/>"},
    )
    url = f"{URL}/{code['id']}"
    refused = await alice.delete(url)
    assert refused.status_code == 409 and "1 conversation," in refused.json()["detail"]
    assert await titles(alice) == {"Gardée", "Perdue"}

    assert (await alice.delete(url, params={"confirm": "true"})).status_code == 204
    assert (await alice.get(url)).status_code == 404
    assert await titles(alice) == {"Gardée"}
    assert (await alice.get(f"/api/conversations/{kept['id']}")).status_code == 200
    with Session(app.state.engine) as s:
        assert s.exec(select(Message)).all() == [] and s.exec(select(Artifact)).all() == []


async def test_the_last_workspace_cannot_be_deleted(user_client, other_user_client):
    (mine,) = (await user_client.get(URL)).json()
    await create(other_user_client)  # another account's workspaces do not count
    response = await user_client.delete(f"{URL}/{mine['id']}", params={"confirm": "true"})
    assert response.status_code == 409
    assert response.json()["detail"] == "Impossible de supprimer ton dernier workspace."
    # Any other one may go, « Personnel » included; new conversations then go to the next one.
    code = await create(user_client)
    deleted = await user_client.delete(f"{URL}/{mine['id']}", params={"confirm": "true"})
    assert deleted.status_code == 204
    assert (await new_chat(user_client, "Suite"))["workspace_id"] == code["id"]


async def test_two_deletions_at_once_keep_one(app, user_client):
    await create(user_client)
    with Session(app.state.engine) as one, Session(app.state.engine) as two:
        owner = user_id(app, "alice")
        first, second = user_workspaces(one, owner)[0], user_workspaces(two, owner)[1]
        assert delete_workspace(one, first) is True
        assert delete_workspace(two, second) is False
    assert len((await user_client.get(URL)).json()) == 1


async def test_deleting_an_account_deletes_its_workspaces(app, admin_client, user_client):
    await new_chat(user_client, "Essai")
    with Session(app.state.engine) as s:
        s.execute(text("DELETE FROM users WHERE username = 'alice'"))
        s.commit()
        assert len(s.exec(select(Workspace)).all()) == 1  # the administrator's
        assert s.exec(select(Conversation)).all() == []


# --- conversations and isolation -----------------------------------------------------


async def test_conversations_stay_in_their_workspace(user_client):
    (mine,) = (await user_client.get(URL)).json()
    code = await create(user_client)
    here = await new_chat(user_client, "Ici")
    there = await new_chat(user_client, "Là-bas", code["id"])
    assert (here["workspace_id"], there["workspace_id"]) == (mine["id"], code["id"])
    assert await titles(user_client, mine["id"]) == {"Ici"}
    assert await titles(user_client, code["id"]) == {"Là-bas"}
    assert await titles(user_client) == {"Ici", "Là-bas"}  # no filter: all of them
    counts = [w["conversation_count"] for w in (await user_client.get(URL)).json()]
    assert counts == [1, 1]


async def test_a_duplicate_stays_in_the_same_workspace(app, alice):  # noqa: F811
    pid = add_provider(app)
    code = await create(alice)
    source = await new_chat(alice, "Source", code["id"])
    await chat_events(alice, source["id"], "bonjour", pid)
    leaf = (await alice.get(f"/api/conversations/{source['id']}")).json()["current_leaf_id"]
    copy = await alice.post(
        f"/api/conversations/{source['id']}/duplicate", json={"message_id": leaf}
    )
    assert copy.status_code == 201 and copy.json()["workspace_id"] == code["id"]


async def test_another_users_workspaces_are_404(admin_client, user_client):
    secret = await create(admin_client, "Secret", instructions="Rien à voir.")
    await new_chat(admin_client, "Privée", secret["id"])
    url = f"{URL}/{secret['id']}"
    assert (await user_client.get(url)).status_code == 404
    assert (await user_client.patch(url, json={"name": "Volé"})).status_code == 404
    assert (await user_client.delete(url, params={"confirm": "true"})).status_code == 404
    params = {"workspace_id": secret["id"]}
    assert (await user_client.get("/api/conversations", params=params)).status_code == 404
    assert (await user_client.post("/api/conversations", json=params)).status_code == 404
    assert [w["name"] for w in (await user_client.get(URL)).json()] == ["Personnel"]
    assert await titles(user_client) == set()
    assert (await admin_client.get(url)).json() == {**secret, "conversation_count": 1}


async def test_internal_numbers_are_not_accepted(app, user_client):
    await new_chat(user_client, "Essai")
    with Session(app.state.engine) as s:
        number = s.exec(select(Workspace)).one().id
    assert (await user_client.get(f"{URL}/{number}")).status_code == 404


# --- shared instructions -------------------------------------------------------------


async def system_prompts(app, client, conversation: str, pid: int) -> list[str]:
    await chat_events(client, conversation, "bonjour", pid)
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    return [m["content"] for m in sent if m["role"] == "system"]


async def test_shared_instructions_are_sent_after_the_models_prompt(app, client, admin_client):
    pid = add_provider(app)
    python = await create(admin_client, instructions="Réponds uniquement en Python.")
    chat = await new_chat(admin_client, "Essai", python["id"])
    assert await system_prompts(app, admin_client, chat["id"], pid) == [
        "Réponds uniquement en Python."
    ]
    saved = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "system_prompt": "Sois poli."},
    )
    assert saved.status_code == 200, saved.text
    assert await system_prompts(app, admin_client, chat["id"], pid) == [
        "Sois poli.\n\nRéponds uniquement en Python."
    ]
    # Changed: the next message of an existing conversation follows the new ones.
    await admin_client.patch(f"{URL}/{python['id']}", json={"instructions": "Et en Rust."})
    assert await system_prompts(app, admin_client, chat["id"], pid) == ["Sois poli.\n\nEt en Rust."]
    # Other workspaces do not see them.
    other = await new_chat(admin_client, "Ailleurs")
    assert await system_prompts(app, admin_client, other["id"], pid) == ["Sois poli."]


async def test_regenerating_uses_the_instructions_too(app, alice):  # noqa: F811
    pid = add_provider(app)
    python = await create(alice, instructions="En Python.")
    chat = await new_chat(alice, "Essai", python["id"])
    await chat_events(alice, chat["id"], "bonjour", pid)
    with Session(app.state.engine) as s:
        answer = by_public_id(s, chat["id"]).current_leaf_id
    response = await alice.post(
        f"/api/messages/{answer}/regenerate", json={"provider_id": pid, "model": "fake-echo"}
    )
    assert response.status_code == 200
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert sent[0] == {"role": "system", "content": "En Python."}


async def test_logged_out(client, app):
    await log_in(client, app, "zoe", "user")
    await client.post("/api/auth/logout")
    assert (await client.get(URL)).status_code == 401
