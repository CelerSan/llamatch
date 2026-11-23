"""Step 33: artifacts attached to a conversation, and their versions."""

import re

import pytest
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from llamatch.artifacts import MAX_CONTENT_CHARS, add_version, create_artifact
from llamatch.models import (
    Artifact,
    ArtifactAuthor,
    ArtifactVersion,
    Message,
)
from tests.test_conversations import by_public_id


async def new_conversation(client) -> str:
    response = await client.post("/api/conversations", json={"title": "Essai"})
    assert response.status_code == 201
    return response.json()["id"]


async def new_artifact(client, conversation_id: int, **fields) -> dict:
    body = {"type": "html", "title": "Bonjour", "content": "<h1>Bonjour</h1>"} | fields
    response = await client.post(f"/api/conversations/{conversation_id}/artifacts", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def test_create_then_add_versions_and_read_any_of_them(user_client):
    cid = await new_conversation(user_client)
    created = await new_artifact(user_client, cid)
    assert re.fullmatch(r"art_[0-9a-f]{6}", created["id"])
    assert created["version"] == 1 and created["latest_version"] == 1
    assert created["author"] == "user" and created["message_id"] is None
    assert created["conversation_id"] == cid and created["type"] == "html"
    aid = created["id"]

    second = await user_client.post(
        f"/api/artifacts/{aid}/versions", json={"content": "<h1>Bonjour !</h1>"}
    )
    assert second.status_code == 201
    assert second.json()["version"] == 2
    assert second.json()["title"] == "Bonjour"  # unchanged without a new title

    latest = (await user_client.get(f"/api/artifacts/{aid}")).json()
    assert (latest["version"], latest["latest_version"]) == (2, 2)
    assert latest["content"] == "<h1>Bonjour !</h1>"
    first = (await user_client.get(f"/api/artifacts/{aid}?version=1")).json()
    assert (first["version"], first["latest_version"]) == (1, 2)
    assert first["content"] == "<h1>Bonjour</h1>"
    assert (await user_client.get(f"/api/artifacts/{aid}?version=3")).status_code == 404

    history = (await user_client.get(f"/api/artifacts/{aid}/versions")).json()
    assert [(v["number"], v["author"], v["size"]) for v in history] == [
        (1, "user", 16),
        (2, "user", 18),
    ]
    listed = (await user_client.get(f"/api/conversations/{cid}/artifacts")).json()
    assert [(a["id"], a["latest_version"]) for a in listed] == [(aid, 2)]


async def test_numbering_is_continuous_and_a_new_title_applies(user_client):
    cid = await new_conversation(user_client)
    aid = (await new_artifact(user_client, cid))["id"]
    for i in range(2, 7):
        r = await user_client.post(f"/api/artifacts/{aid}/versions", json={"content": f"v{i}"})
        assert r.json()["version"] == i
    renamed = await user_client.post(
        f"/api/artifacts/{aid}/versions", json={"content": "v7", "title": "  Nouveau titre "}
    )
    assert renamed.json()["title"] == "Nouveau titre"
    history = (await user_client.get(f"/api/artifacts/{aid}/versions")).json()
    assert [v["number"] for v in history] == list(range(1, 8))


async def test_a_version_number_cannot_be_used_twice(app, user_client):
    cid = await new_conversation(user_client)
    aid = (await new_artifact(user_client, cid))["id"]
    with Session(app.state.engine) as db:
        db.add(ArtifactVersion(artifact_id=aid, number=1, content="doublon", author="user"))
        with pytest.raises(IntegrityError):
            db.commit()


async def test_versions_written_by_the_model_keep_their_answer(app, user_client):
    cid = await new_conversation(user_client)
    with Session(app.state.engine) as db:
        conversation = by_public_id(db, cid)
        answer = Message(
            conversation_id=conversation.id, role="assistant", content="Voici la page."
        )
        db.add(answer)
        db.commit()
        db.refresh(answer)
        artifact, version = create_artifact(
            db, conversation, "svg", "Logo", "<svg/>", ArtifactAuthor.LLM, answer.id
        )
        add_version(db, artifact, "<svg></svg>", ArtifactAuthor.LLM, answer.id)
        aid, mid = artifact.id, answer.id
    history = (await user_client.get(f"/api/artifacts/{aid}/versions")).json()
    assert [(v["number"], v["author"], v["message_id"]) for v in history] == [
        (1, "llm", mid),
        (2, "llm", mid),
    ]
    # The answer is deleted: the versions stay, without their answer.
    with Session(app.state.engine) as db:
        db.delete(db.get(Message, mid))
        db.commit()
    history = (await user_client.get(f"/api/artifacts/{aid}/versions")).json()
    assert [v["message_id"] for v in history] == [None, None]


async def test_deleting_the_conversation_deletes_its_artifacts(app, user_client):
    cid = await new_conversation(user_client)
    aid = (await new_artifact(user_client, cid))["id"]
    await user_client.post(f"/api/artifacts/{aid}/versions", json={"content": "v2"})
    assert (await user_client.delete(f"/api/conversations/{cid}")).status_code == 204
    assert (await user_client.get(f"/api/artifacts/{aid}")).status_code == 404
    with Session(app.state.engine) as db:
        assert db.exec(select(Artifact)).all() == []
        assert db.exec(select(ArtifactVersion)).all() == []


@pytest.mark.parametrize(
    "fields",
    [
        {"type": "pdf"},
        {"title": "   "},
        {"title": "x" * 201},
        {"content": "x" * (MAX_CONTENT_CHARS + 1)},
    ],
)
async def test_invalid_artifacts_are_refused(user_client, fields):
    cid = await new_conversation(user_client)
    body = {"type": "html", "title": "Bonjour", "content": "<p/>"} | fields
    response = await user_client.post(f"/api/conversations/{cid}/artifacts", json=body)
    assert response.status_code == 422


async def test_every_type_of_the_plan_is_accepted(user_client):
    cid = await new_conversation(user_client)
    types = ["html", "svg", "mermaid", "chartjs", "vegalite", "react", "table", "markdown", "code"]
    for kind in types:
        await new_artifact(user_client, cid, type=kind)
    listed = (await user_client.get(f"/api/conversations/{cid}/artifacts")).json()
    assert [a["type"] for a in listed] == types


async def test_another_user_can_neither_see_nor_change_an_artifact(user_client, other_user_client):
    """Isolation (rule 11): always 404, never 403."""
    cid = await new_conversation(user_client)
    aid = (await new_artifact(user_client, cid))["id"]
    bob = other_user_client
    assert (await bob.get(f"/api/artifacts/{aid}")).status_code == 404
    assert (await bob.get(f"/api/artifacts/{aid}?version=1")).status_code == 404
    assert (await bob.get(f"/api/artifacts/{aid}/versions")).status_code == 404
    response = await bob.post(f"/api/artifacts/{aid}/versions", json={"content": "piraté"})
    assert response.status_code == 404
    assert (await bob.get(f"/api/conversations/{cid}/artifacts")).status_code == 404
    response = await bob.post(
        f"/api/conversations/{cid}/artifacts",
        json={"type": "html", "title": "Intrus", "content": "<p/>"},
    )
    assert response.status_code == 404
    # Nothing changed for Alice.
    history = (await user_client.get(f"/api/artifacts/{aid}/versions")).json()
    assert [v["number"] for v in history] == [1]
    assert len((await user_client.get(f"/api/conversations/{cid}/artifacts")).json()) == 1


async def test_artifacts_are_in_the_json_export(user_client):
    cid = await new_conversation(user_client)
    aid = (await new_artifact(user_client, cid))["id"]
    await user_client.post(f"/api/artifacts/{aid}/versions", json={"content": "<h1>v2</h1>"})
    data = (await user_client.get(f"/api/conversations/{cid}/export")).json()
    from tests.test_export import VALIDATOR

    VALIDATOR.validate(data)
    assert data["llamatch_export_version"] == 3
    [artifact] = data["artifacts"]
    assert artifact["id"] == aid
    assert [v["content"] for v in artifact["versions"]] == ["<h1>Bonjour</h1>", "<h1>v2</h1>"]
