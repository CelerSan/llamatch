"""Step 27: exporting a conversation as JSON (every branch) or Markdown (branch shown)."""

import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, ValidationError

from llamatch.export import export_json, export_markdown, file_name
from tests.export_reference import EXPORTED_AT, build_reference
from tests.test_conversations import user_id

FIXTURES = Path(__file__).parent / "fixtures"
SCHEMA = json.loads(
    (Path(__file__).parents[1] / "llamatch/schemas/export-v3.schema.json").read_text()
)
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=Draft202012Validator.FORMAT_CHECKER)


@pytest.fixture
async def reference(app, user_client, db_session):
    return build_reference(db_session, user_id(app, "alice"))


async def test_json_export_is_valid_and_has_every_branch(user_client, reference):
    response = await user_client.get(f"/api/conversations/{reference.public_id}/export?format=json")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    disposition = response.headers["content-disposition"]
    assert disposition.startswith('attachment; filename="llamatch-compter-un-deux-trois.json"')
    assert "filename*=UTF-8''llamatch-compter-un-deux-trois.json" in disposition

    data = response.json()
    VALIDATOR.validate(data)
    contents = [m["content"] for m in data["messages"]]
    assert {"un", "deux", "DEUX", "trois"} <= set(contents)  # both branches
    assert len(data["messages"]) == 8
    by_id = {m["id"]: m for m in data["messages"]}
    assert by_id[data["conversation"]["current_leaf_id"]]["content"].endswith("**DEUX**")
    # The tree can be rebuilt: every parent is in the file.
    assert all(m["parent_id"] is None or m["parent_id"] in by_id for m in data["messages"])


async def test_json_is_the_default_format(user_client, reference):
    response = await user_client.get(f"/api/conversations/{reference.public_id}/export")
    assert response.headers["content-type"] == "application/json"


async def test_markdown_export_has_the_branch_shown_in_order(user_client, reference):
    response = await user_client.get(f"/api/conversations/{reference.public_id}/export?format=md")
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/markdown; charset=utf-8"
    assert 'filename="llamatch-compter-un-deux-trois.md"' in response.headers["content-disposition"]
    text = response.text
    assert text.startswith("# Compter : un, deux… trois !\n")
    positions = [text.index(part) for part in ("\nun\n", "Écho : un", "\nDEUX\n", "**DEUX**")]
    assert positions == sorted(positions)
    assert "trois" not in text.split("\n", 1)[1]  # only in the title: not on this branch
    assert "<details>\n<summary>Réflexion</summary>\n\nJe compte jusqu'à deux." in text


def test_reference_export_matches_the_expected_files(app, db_session):
    """Non-regression: any change of the formats shows up here (update the fixtures on
    purpose, and the JSON schema with them)."""
    from tests.conftest import create_account

    user = create_account(app, "ada")
    conversation = build_reference(db_session, user.id)
    expected_json = json.loads((FIXTURES / "export_reference.json").read_text())
    assert export_json(db_session, conversation, EXPORTED_AT) == expected_json
    expected_md = (FIXTURES / "export_reference.md").read_text()
    assert export_markdown(db_session, conversation, EXPORTED_AT) == expected_md


def test_the_reference_file_follows_the_schema():
    VALIDATOR.validate(json.loads((FIXTURES / "export_reference.json").read_text()))
    broken = json.loads((FIXTURES / "export_reference.json").read_text())
    broken["messages"][0]["role"] = "robot"
    with pytest.raises(ValidationError):
        VALIDATOR.validate(broken)


async def test_no_secret_nor_account_data_is_exported(user_client, reference):
    text = (await user_client.get(f"/api/conversations/{reference.public_id}/export")).text
    for secret in ("secret", "api_key", "password", "alice", "user_id", "base_url", "fake-llm/v1"):
        assert secret not in text, secret


async def test_interrupted_and_failed_answers_in_markdown(app, user_client, db_session):
    from llamatch.models import Message
    from tests.test_conversations import new_conversation

    conversation = new_conversation(db_session, user_id(app, "alice"), title="Pannes")
    for role, content, status, meta in (
        ("user", "raconte", "complete", {}),
        ("assistant", "morceau 1", "interrupted", {}),
        ("user", "#erreur500", "complete", {}),
        ("assistant", "", "error", {"error": "Le serveur du modèle a rencontré une erreur."}),
    ):
        m = Message(
            conversation_id=conversation.id,
            parent_id=conversation.current_leaf_id,
            role=role,
            content=content,
            status=status,
            meta=meta,
        )
        db_session.add(m)
        db_session.flush()
        conversation.current_leaf_id = m.id
    db_session.add(conversation)
    db_session.commit()
    url = f"/api/conversations/{conversation.public_id}/export?format=md"
    text = (await user_client.get(url)).text
    assert "morceau 1\n\n_(réponse interrompue)_" in text
    assert "> ⚠️ La réponse a échoué : Le serveur du modèle a rencontré une erreur." in text


async def test_export_is_private_and_checks_the_format(user_client, other_user_client, reference):
    url = f"/api/conversations/{reference.public_id}/export"
    assert (await other_user_client.get(url)).status_code == 404
    assert (await other_user_client.get(f"{url}?format=md")).status_code == 404
    assert (await user_client.get(f"{url}?format=pdf")).status_code == 422


@pytest.mark.parametrize(
    ("title", "name"),
    [
        ("Tri Python : les bases !", "llamatch-tri-python-les-bases.md"),
        ("Été à Noël", "llamatch-ete-a-noel.md"),
        ("日本語だけ", "llamatch-conversation.md"),
        ("x" * 100, f"llamatch-{'x' * 60}.md"),
    ],
)
def test_file_names(title, name):
    assert file_name(title, "md") == name


def test_older_formats_keep_their_schema():
    """Version 3 (step 33) only adds `artifacts`: the same file without it, as version 2,
    still follows the version 2 schema (older files stay readable)."""
    v2 = json.loads(
        (Path(__file__).parents[1] / "llamatch/schemas/export-v2.schema.json").read_text()
    )
    older = json.loads((FIXTURES / "export_reference.json").read_text())
    del older["artifacts"]
    older["llamatch_export_version"] = 2
    Draft202012Validator(v2).validate(older)
    with pytest.raises(ValidationError):  # version 3 requires the artifacts
        VALIDATOR.validate(older | {"llamatch_export_version": 3})
