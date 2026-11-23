"""Step 33a: conversations and accounts are shown by a random public id (12 letters and
digits), never by their internal number."""

import re

from sqlmodel import Session, select

from llamatch.models import Conversation, User, new_public_id
from tests.test_conversations import by_public_id, user_public_id

PUBLIC_ID = re.compile(r"[A-Za-z0-9]{12}")


def test_format_and_randomness():
    drawn = {new_public_id() for _ in range(2000)}
    assert len(drawn) == 2000  # never the same twice
    assert all(PUBLIC_ID.fullmatch(p) for p in drawn)


async def test_conversations_are_known_only_by_their_public_id(app, user_client):
    created = (await user_client.post("/api/conversations", json={"title": "Essai"})).json()
    other = (await user_client.post("/api/conversations", json={"title": "Autre"})).json()
    assert PUBLIC_ID.fullmatch(created["id"]) and created["id"] != other["id"]
    with Session(app.state.engine) as s:
        internal = by_public_id(s, created["id"]).id
    assert (await user_client.get(f"/api/conversations/{created['id']}")).status_code == 200
    # The internal number is not accepted anywhere (no redirection either).
    for path in ("", "/tree", "/export", "/artifacts"):
        response = await user_client.get(f"/api/conversations/{internal}{path}")
        assert response.status_code == 404, path
    listed = (await user_client.get("/api/conversations")).json()
    assert {c["id"] for c in listed} == {created["id"], other["id"]}


async def test_another_users_conversation_is_still_404(user_client, other_user_client):
    created = (await user_client.post("/api/conversations", json={})).json()
    assert (await other_user_client.get(f"/api/conversations/{created['id']}")).status_code == 404
    response = await other_user_client.delete(f"/api/conversations/{created['id']}")
    assert response.status_code == 404
    assert (await user_client.get(f"/api/conversations/{created['id']}")).status_code == 200


async def test_artifacts_give_the_conversation_public_id(user_client):
    created = (await user_client.post("/api/conversations", json={})).json()
    artifact = (
        await user_client.post(
            f"/api/conversations/{created['id']}/artifacts",
            json={"type": "svg", "title": "Logo", "content": "<svg/>"},
        )
    ).json()
    assert artifact["conversation_id"] == created["id"]
    read = (await user_client.get(f"/api/artifacts/{artifact['id']}")).json()
    assert read["conversation_id"] == created["id"]


async def test_accounts_are_known_only_by_their_public_id(app, admin_client, user_client):
    me = (await user_client.get("/api/auth/me")).json()
    alice = user_public_id(app, "alice")
    assert me["id"] == alice and PUBLIC_ID.fullmatch(alice)
    users = (await admin_client.get("/api/admin/users")).json()
    assert all(PUBLIC_ID.fullmatch(u["id"]) for u in users)
    assert alice in {u["id"] for u in users}
    with Session(app.state.engine) as s:
        internal = s.exec(select(User.id).where(User.public_id == alice)).one()
    response = await admin_client.patch(f"/api/admin/users/{internal}", json={"is_active": False})
    assert response.status_code == 404  # the internal number is not accepted
    response = await admin_client.patch(f"/api/admin/users/{alice}", json={"display_name": "Ali"})
    assert response.status_code == 200 and response.json()["id"] == alice


async def test_no_internal_number_in_the_answers(app, user_client):
    """The conversation and account fields of the answers carry public ids only."""
    created = (await user_client.post("/api/conversations", json={"title": "Essai"})).json()
    with Session(app.state.engine) as s:
        conversation = s.exec(select(Conversation)).one()
        assert conversation.public_id == created["id"]
    for body in (
        created,
        (await user_client.get(f"/api/conversations/{created['id']}")).json(),
        *(await user_client.get("/api/conversations")).json(),
    ):
        assert isinstance(body["id"], str) and PUBLIC_ID.fullmatch(body["id"])
    assert isinstance((await user_client.get("/api/auth/me")).json()["id"], str)
