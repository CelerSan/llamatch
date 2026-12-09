"""Step 36a: visuals drawn in the answer, read while it streams, kept in its text in a form
only Llamatch writes, and sent back to the model without their content."""

import pytest
from httpx import AsyncClient

from llamatch import visuals
from llamatch.artifact_parser import ArtifactParser
from tests.conftest import StreamingASGITransport, log_in
from tests.test_artifact_detection import chat_requests, system_prompt
from tests.test_chat import add_provider, chat_events, text_of

pytestmark = pytest.mark.artifacts_on

ANSWER = (
    "Le cycle :\n\n"
    '<visual title="cycle">\n<svg viewBox="0 0 10 10"></svg>\n</visual>\n\n'
    '<artifact id="a" type="html" title="Page">\n<p>x</p>\n</artifact>\n'
    '<visual title="deux">\n<p>widget</p>\n</visual>Fin'
)


def events(pieces: list[str], tags=("artifact", "visual")) -> list[tuple]:
    parser = ArtifactParser(tags)
    found = []
    for piece in pieces:
        found += parser.feed(piece)
    found += parser.flush()
    merged: list[tuple] = []
    for kind, value in found:
        if kind in ("text", "delta") and merged and merged[-1][0] == kind:
            merged[-1] = (kind, merged[-1][1] + value)
        else:
            merged.append((kind, value))
    return [(k, (v.tag, v.attributes)) if hasattr(v, "attributes") else (k, v) for k, v in merged]


EXPECTED = [
    ("text", "Le cycle :\n\n"),
    ("start", ("visual", {"title": "cycle"})),
    ("delta", '\n<svg viewBox="0 0 10 10"></svg>\n'),
    ("end", False),
    ("text", "\n\n"),
    ("start", ("artifact", {"id": "a", "type": "html", "title": "Page"})),
    ("delta", "\n<p>x</p>\n"),
    ("end", False),
    ("text", "\n"),
    ("start", ("visual", {"title": "deux"})),
    ("delta", "\n<p>widget</p>\n"),
    ("end", False),
    ("text", "Fin"),
]


@pytest.mark.parametrize("size", [1, 2, 3, 7, 50])
def test_visuals_and_artifacts_split_anywhere(size):
    pieces = [ANSWER[i : i + size] for i in range(0, len(ANSWER), size)]
    assert events(pieces) == EXPECTED


def test_a_visual_never_closed_ends_incomplete():
    assert events(['Voici <visual title="x">\n<svg>']) == [
        ("text", "Voici "),
        ("start", ("visual", {"title": "x"})),
        ("delta", "\n<svg>"),
        ("end", True),
    ]


def test_tags_not_asked_for_stay_text():
    assert events([ANSWER], tags=("artifact",))[0] == (
        "text",
        'Le cycle :\n\n<visual title="cycle">\n<svg viewBox="0 0 10 10"></svg>\n</visual>\n\n',
    )
    assert events(["<visuals> <visualize>"], tags=("visual",)) == [
        ("text", "<visuals> <visualize>")
    ]


def test_the_stored_form_and_what_the_model_sees_again():
    stored = (
        "Avant"
        + visuals.start(visuals.clean_title("Le [cycle]\nde l'eau"))
        + visuals.safe_content("<p>[[/visual]]</p>")
        + visuals.end(False)
        + "Après"
    )
    assert stored == (
        "Avant\n\n[[visual:Le cycle de l'eau]]\n<p>[[ /visual]]</p>\n[[/visual]]\n\nAprès"
    )
    assert visuals.for_model(stored) == (
        'Avant\n\n<visual title="Le cycle de l&#x27;eau" />\n\nAprès'
    )
    assert visuals.clean_title("") == "visual"
    assert len(visuals.clean_title("x" * 500)) == visuals.MAX_TITLE


# --- in a conversation ------------------------------------------------------------------


@pytest.fixture
async def alice(app):
    async with AsyncClient(transport=StreamingASGITransport(app), base_url="http://test") as c:
        yield await log_in(c, app, "alice", "user")


@pytest.fixture
def provider_id(app) -> int:
    return add_provider(app)


@pytest.fixture
async def conversation_id(alice) -> str:
    return (await alice.post("/api/conversations", json={"title": "Essai"})).json()["id"]


async def say(alice, conversation_id, provider_id, text, **extra):
    return await chat_events(
        alice, conversation_id, text, provider_id, model="fake-artifact", **extra
    )


async def test_a_visual_is_kept_in_the_answer(app, alice, conversation_id, provider_id):
    found = await say(alice, conversation_id, provider_id, "#visuel")
    answer = text_of(found)
    assert "[[visual:cycle_de_l_eau]]\n" in answer and "Évaporation" in answer
    assert answer.count("[[/visual]]") == 1 and "<visual" not in answer
    assert not [n for n, _ in found if n.startswith("artifact_")]  # not an artifact
    assert (await alice.get(f"/api/conversations/{conversation_id}/artifacts")).json() == []
    saved = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert saved["visuals_enabled"] is True
    assert saved["messages"][-1]["content"] == answer
    # The model is told about visuals; next time it sees the visual without its content.
    assert "# Visuals" in system_prompt(chat_requests(app)[-1])
    await say(alice, conversation_id, provider_id, "Merci")
    past = chat_requests(app)[-1]["messages"][-2]["content"]
    assert '<visual title="cycle_de_l_eau" />' in past and "Évaporation" not in past


async def test_a_cut_visual_is_marked_incomplete(alice, conversation_id, provider_id):
    answer = text_of(await say(alice, conversation_id, provider_id, "#visuel-coupe"))
    assert answer.endswith("[[/visual:incomplete]]\n\n")


async def test_a_visual_too_long_is_cut(app, monkeypatch, alice, conversation_id, provider_id):
    monkeypatch.setattr(visuals, "MAX_VISUAL_CHARS", 100)
    answer = text_of(await say(alice, conversation_id, provider_id, "#widget"))
    start = answer.index("[[visual:recette_du_jour]]\n") + len("[[visual:recette_du_jour]]\n")
    end = answer.index("\n[[/visual:incomplete]]")
    assert end - start <= 100


async def test_the_switch(app, alice, conversation_id, provider_id):
    # Off: no instructions, the tag is left as text (never drawn).
    answer = text_of(await say(alice, conversation_id, provider_id, "#visuel", visuals=False))
    assert "aucune consigne de visuels" in answer
    assert "# Visuals" not in system_prompt(chat_requests(app)[-1])
    saved = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert saved["visuals_enabled"] is False
    # Visuals without artifacts: only the visual guide.
    answer = text_of(
        await say(alice, conversation_id, provider_id, "#widget", visuals=True, artifacts=False)
    )
    assert "[[visual:recette_du_jour]]" in answer
    system = system_prompt(chat_requests(app)[-1])
    assert "# Visuals" in system and "# Artifacts" not in system


async def test_a_visual_request_gets_the_visual_rules(app, alice, conversation_id, provider_id):
    found = await say(alice, conversation_id, provider_id, "#consignes avec un widget interactif")
    assert "règles détaillées reçues : visuals" in text_of(found)
    found = await say(alice, conversation_id, provider_id, "#consignes un widget", visuals=False)
    assert "règles détaillées reçues : aucune" in text_of(found)


async def test_new_conversations_and_copies_keep_the_switch(alice, conversation_id, provider_id):
    await say(alice, conversation_id, provider_id, "Bonjour", visuals=False)
    saved = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    copy = await alice.post(
        f"/api/conversations/{conversation_id}/duplicate",
        json={"message_id": saved["messages"][-1]["id"]},
    )
    assert copy.status_code in (200, 201), copy.text
    assert copy.json()["visuals_enabled"] is False
