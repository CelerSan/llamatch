"""Step 34: artifacts written by the model are found while its answer streams, saved, and
replaced in the answer by a reference; a known id makes a new version."""

import re

import pytest
from httpx import AsyncClient
from sqlmodel import Session, select

from llamatch.artifact_stream import (
    ArtifactRecorder,
    Known,
    clean_content,
    for_model,
    normalize_type,
)
from llamatch.chat import history
from llamatch.models import Artifact, ArtifactVersion, Message, MessageRole, MessageStatus
from tests.conftest import StreamingASGITransport, log_in
from tests.test_artifacts import new_artifact
from tests.test_chat import (
    add_provider,
    chat_events,
    conversation,
    message,
    parse_sse,
    send,
    text_of,
)


@pytest.fixture
async def alice(app):
    """Alice, logged in through a transport that really streams the responses."""
    async with AsyncClient(transport=StreamingASGITransport(app), base_url="http://test") as c:
        yield await log_in(c, app, "alice", "user")


@pytest.fixture
def provider_id(app) -> int:
    return add_provider(app)


@pytest.fixture
async def conversation_id(alice) -> str:
    return (await alice.post("/api/conversations", json={"title": "Essai"})).json()["id"]


# New conversations as in production: « Artefacts » on (see tests/conftest.py).
pytestmark = pytest.mark.artifacts_on

REFERENCE = re.compile(r"\[\[artifact:(art_[0-9a-f]{6}):v(\d+)\]\]")


def artifact_events(events) -> list[tuple[str, dict]]:
    return [(name, data) for name, data in events if name.startswith("artifact_")]


def versions(app, artifact_id: str) -> list[ArtifactVersion]:
    with Session(app.state.engine) as s:
        return list(
            s.exec(
                select(ArtifactVersion)
                .where(ArtifactVersion.artifact_id == artifact_id)
                .order_by(ArtifactVersion.number)
            )
        )


def chat_requests(app) -> list[dict]:
    return app.state.model_catalog.transport.chat_requests


def system_prompt(request: dict) -> str:
    return next((m["content"] for m in request["messages"] if m["role"] == "system"), "")


async def test_create_then_modify_makes_version_2(app, alice, conversation_id, provider_id):
    events = await chat_events(alice, conversation_id, "crée", provider_id, model="fake-artifact")
    found = artifact_events(events)
    names = [name for name, _ in found]
    assert names[0] == "artifact_start" and names[-1] == "artifact_end"
    assert set(names[1:-1]) == {"artifact_delta"} and len(names) > 3  # streamed in pieces
    start, end = found[0][1], found[-1][1]
    artifact_id = start["id"]
    assert re.fullmatch(r"art_[0-9a-f]{6}", artifact_id)  # drawn by Llamatch, not "art_page"
    assert (start["artifact_type"], start["title"], start["update"]) == (
        "html",
        "Page de bienvenue",
        False,
    )
    assert end == {
        "id": artifact_id,
        "artifact_type": "html",
        "title": "Page de bienvenue",
        "version": 1,
        "incomplete": False,
    }
    streamed = "".join(d["text"] for n, d in found if n == "artifact_delta")
    assert "<h1>Bonjour</h1>" in streamed

    # The answer keeps a reference instead of the content, streamed and saved alike.
    answer_id = events[1][1]["id"]
    content = text_of(events)
    assert content == message(app, answer_id).content
    assert REFERENCE.findall(content) == [(artifact_id, "1")]
    assert "<artifact" not in content and "<h1>" not in content
    assert content.startswith("Voici une page de bienvenue.")
    assert content.endswith("Dis-moi si tu veux la modifier.")

    (v1,) = versions(app, artifact_id)
    assert v1.content.startswith("<!DOCTYPE html>") and v1.content.endswith("</html>")
    assert (v1.author, v1.message_id, v1.incomplete) == ("llm", answer_id, False)

    # Second message: the model is told the artifact exists, and reuses its id.
    events = await chat_events(
        alice, conversation_id, "modifie", provider_id, model="fake-artifact"
    )
    prompt = system_prompt(chat_requests(app)[-1])
    assert "# Artifacts" in prompt
    assert f'<artifact id="{artifact_id}" type="html" title="Page de bienvenue" version="1" />' in (
        prompt
    )
    found = artifact_events(events)
    assert found[0][1]["id"] == artifact_id and found[0][1]["update"] is True
    assert found[-1][1]["version"] == 2
    assert REFERENCE.findall(text_of(events)) == [(artifact_id, "2")]
    v1, v2 = versions(app, artifact_id)
    assert "version modifiée" in v2.content and v2.author == "llm"
    assert v2.message_id == events[1][1]["id"]

    listed = (await alice.get(f"/api/conversations/{conversation_id}/artifacts")).json()
    assert [(a["id"], a["latest_version"]) for a in listed] == [(artifact_id, 2)]


async def test_past_references_go_back_to_the_model_as_self_closing_tags(
    app, alice, conversation_id, provider_id
):
    await chat_events(alice, conversation_id, "crée", provider_id, model="fake-artifact")
    await chat_events(alice, conversation_id, "modifie", provider_id, model="fake-artifact")
    request = chat_requests(app)[-1]
    sent = "\n".join(str(m["content"]) for m in request["messages"])
    assert "[[artifact:" not in sent
    past_answer = request["messages"][-2]
    assert past_answer["role"] == "assistant"
    assert re.search(
        r'<artifact id="art_[0-9a-f]{6}" type="html" title="Page de bienvenue" version="1" />',
        past_answer["content"],
    )
    assert "<h1>Bonjour</h1>" not in sent  # the content itself is not sent back (step 38)


async def test_two_artifacts_in_one_answer(app, alice, conversation_id, provider_id):
    events = await chat_events(alice, conversation_id, "#deux", provider_id, model="fake-artifact")
    ends = [d for n, d in events if n == "artifact_end"]
    assert [(e["artifact_type"], e["title"], e["version"]) for e in ends] == [
        ("html", "Page de bienvenue", 1),
        ("mermaid", "Schéma", 1),
    ]
    content = text_of(events)
    assert [r[0] for r in REFERENCE.findall(content)] == [e["id"] for e in ends]
    assert "Et un diagramme" in content and content.endswith("C'est tout.")
    (schema,) = versions(app, ends[1]["id"])
    assert schema.content.startswith("flowchart TD")


async def test_an_unclosed_artifact_is_kept_incomplete(app, alice, conversation_id, provider_id):
    events = await chat_events(
        alice, conversation_id, "#incomplet", provider_id, model="fake-artifact"
    )
    (end,) = [d for n, d in events if n == "artifact_end"]
    assert end["incomplete"] is True and end["version"] == 1
    (saved,) = versions(app, end["id"])
    assert saved.incomplete is True
    assert saved.content == "<h1>Cette page ne sera jamais"
    answer = message(app, events[1][1]["id"])
    assert REFERENCE.findall(answer.content) == [(end["id"], "1")]
    listed = (await alice.get(f"/api/conversations/{conversation_id}/artifacts")).json()
    assert listed[0]["incomplete_versions"] == [1]
    detail = (await alice.get(f"/api/artifacts/{end['id']}")).json()
    assert detail["incomplete"] is True


async def test_a_mention_of_a_known_artifact_becomes_a_reference(
    app, alice, conversation_id, provider_id
):
    created = await chat_events(alice, conversation_id, "crée", provider_id, model="fake-artifact")
    artifact_id = next(d["id"] for n, d in created if n == "artifact_end")
    events = await chat_events(
        alice, conversation_id, "#mention", provider_id, model="fake-artifact"
    )
    assert artifact_events(events) == []
    assert REFERENCE.findall(text_of(events)) == [(artifact_id, "1")]
    assert len(versions(app, artifact_id)) == 1  # no new version


async def test_switched_off_no_instructions_and_no_detection(
    app, alice, conversation_id, provider_id
):
    events = await chat_events(
        alice, conversation_id, "crée", provider_id, model="fake-artifact", artifacts=False
    )
    assert "aucune consigne d'artefacts" in text_of(events)
    assert "# Artifacts" not in system_prompt(chat_requests(app)[-1])
    assert conversation(app, conversation_id).artifacts_enabled is False
    detail = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert detail["artifacts_enabled"] is False

    # Tags written anyway stay text when the switch is off.
    response = await send(alice, conversation_id, '<artifact type="html">x</artifact>', provider_id)
    assert '<artifact type="html">x</artifact>' in text_of(parse_sse(response.text))
    with Session(app.state.engine) as s:
        assert s.exec(select(Artifact)).all() == []

    # Switched on again: saved with the conversation, the artifact is created.
    events = await chat_events(
        alice, conversation_id, "crée", provider_id, model="fake-artifact", artifacts=True
    )
    assert [n for n, _ in events if n == "artifact_end"] == ["artifact_end"]
    assert conversation(app, conversation_id).artifacts_enabled is True


async def test_on_by_default(app, alice, conversation_id):
    detail = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert detail["artifacts_enabled"] is True


async def test_an_id_of_another_conversation_or_user_is_never_reused(
    app, alice, conversation_id, provider_id, other_user_client
):
    """The model names an artifact of Bob: a new artifact is created for Alice, Bob's is
    untouched."""
    bob_conversation = await other_user_client.post("/api/conversations", json={"title": "B"})
    bob_artifact = await new_artifact(other_user_client, bob_conversation.json()["id"])
    tag = f'<artifact id="{bob_artifact["id"]}" type="html" title="Volé">pris</artifact>'
    events = await chat_events(alice, conversation_id, tag, provider_id)  # fake-echo repeats it
    (end,) = [d for n, d in events if n == "artifact_end"]
    assert end["id"] != bob_artifact["id"] and end["version"] == 1
    assert [v.content for v in versions(app, bob_artifact["id"])] == ["<h1>Bonjour</h1>"]
    assert [v.content for v in versions(app, end["id"])] == ["pris"]


async def test_the_same_model_id_twice_in_one_answer_makes_two_versions(
    app, alice, conversation_id, provider_id
):
    tags = (
        '<artifact id="art_moi" type="markdown" title="Note">un</artifact> puis '
        '<artifact id="art_moi" title="Note 2">deux</artifact>'
    )
    events = await chat_events(alice, conversation_id, tags, provider_id)
    ends = [d for n, d in events if n == "artifact_end"]
    assert ends[0]["id"] == ends[1]["id"]
    assert [e["version"] for e in ends] == [1, 2]
    assert ends[1]["title"] == "Note 2" and ends[1]["artifact_type"] == "markdown"
    assert [v.content for v in versions(app, ends[0]["id"])] == ["un", "deux"]


async def test_an_answer_stopped_keeps_the_artifact_incomplete(app, provider_id, alice):
    """The browser goes away while the artifact is written: what was received is saved."""
    cid = (await alice.post("/api/conversations", json={"title": "Stop"})).json()["id"]
    conv = conversation(app, cid)
    with Session(app.state.engine) as s:
        answer = Message(
            conversation_id=conv.id,
            role=MessageRole.ASSISTANT,
            status=MessageStatus.STREAMING,
            content="",
        )
        s.add(answer)
        s.commit()
        answer_id = answer.id
    recorder = ArtifactRecorder(app.state.engine, conv.id, answer_id)
    outputs = recorder.feed('Voici <artifact type="svg" title="Logo"><svg><circle')
    assert [o[1] for o in outputs if o[0] == "event"] == ["artifact_start", "artifact_delta"]
    outputs = recorder.flush()
    end = next(o[2] for o in outputs if o[0] == "event" and o[1] == "artifact_end")
    assert end["incomplete"] is True and end["artifact_type"] == "svg"
    (saved,) = versions(app, end["id"])
    assert (saved.content, saved.incomplete, saved.message_id) == ("<svg><circle", True, answer_id)


def test_types_aliases_and_guesses():
    assert normalize_type("HTML") == "html"
    assert normalize_type("application/vnd.ant.react") == "react"
    assert normalize_type("image/svg+xml") == "svg"
    assert normalize_type("vega-lite") == "vegalite"
    assert normalize_type(None, "<svg viewBox='0 0 1 1'></svg>") == "svg"
    assert normalize_type("inconnu", "<!doctype html><p>") == "html"
    assert normalize_type(None, "flowchart LR\n a-->b") == "mermaid"
    assert normalize_type(None, "# Titre") == "markdown"
    assert normalize_type(None, "print(1)") == "code"


def test_content_is_cleaned_of_blank_lines_and_a_wrapping_code_block():
    assert clean_content("\n\n<p>x</p>\n\n") == "<p>x</p>"
    assert clean_content("\n```html\n<p>x</p>\n```\n") == "<p>x</p>"
    inner = "Texte\n```python\nprint(1)\n```\nFin"
    assert clean_content(f"\n{inner}\n") == inner  # a code block inside stays


def test_for_model_escapes_titles_and_keeps_unknown_references():
    known = {"art_aaaaaa": Known("html", 'Page "x" & <y>', 3)}
    text = "Avant [[artifact:art_aaaaaa:v2]] et [[artifact:art_bbbbbb:v1]]"
    assert for_model(text, known) == (
        'Avant <artifact id="art_aaaaaa" type="html" title="Page &quot;x&quot; &amp; &lt;y&gt;"'
        ' version="2" /> et <artifact id="art_bbbbbb" version="1" />'
    )


def test_history_with_reasoning_also_converts_references():
    answer = Message(
        id=2,
        conversation_id=1,
        role=MessageRole.ASSISTANT,
        content="Voici [[artifact:art_aaaaaa:v1]]",
        reasoning="Je réfléchis",
        status=MessageStatus.COMPLETE,
    )
    question = Message(id=1, conversation_id=1, role=MessageRole.USER, content="crée")
    sent, _ = history(
        [question, answer], include_reasoning=True, artifacts={"art_aaaaaa": Known("svg", "L", 1)}
    )
    assert sent[1]["content"].startswith("<think>\nJe réfléchis\n</think>")
    assert '<artifact id="art_aaaaaa" type="svg" title="L" version="1" />' in sent[1]["content"]
    assert "[[artifact:" not in sent[1]["content"]


async def test_artifact_isolation(app, alice, conversation_id, provider_id, other_user_client):
    """Another user cannot read an artifact written by Alice's model (404)."""
    events = await chat_events(alice, conversation_id, "crée", provider_id, model="fake-artifact")
    artifact_id = next(d["id"] for n, d in events if n == "artifact_end")
    assert (await other_user_client.get(f"/api/artifacts/{artifact_id}")).status_code == 404
    assert (await alice.get(f"/api/artifacts/{artifact_id}")).status_code == 200


async def test_instructions_come_after_the_models_system_prompt(app, admin_client):
    """The administrator's system prompt stays first; the artifact instructions follow it."""
    pid = add_provider(app)
    response = await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "system_prompt": "Sois bref."},
    )
    assert response.status_code == 200, response.text
    cid = (await admin_client.post("/api/conversations", json={"title": "Essai"})).json()["id"]
    await send(admin_client, cid, "Bonjour", pid)
    system = chat_requests(app)[-1]["messages"][0]
    assert system["role"] == "system"
    # Step 39b: the cards come first (they win over an artifact when one fits), then the
    # artifacts.
    assert system["content"].startswith("Sois bref.\n\n# Cards\n")
    assert system["content"].index("# Cards") < system["content"].index("\n# Artifacts\n")
