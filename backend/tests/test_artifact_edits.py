"""Step 38: targeted changes (<artifact_edit>), and the latest content of the artifacts the
user names (@art_x) or has open, given to the model."""

import pytest
from httpx import AsyncClient
from sqlmodel import Session, select

from llamatch.artifact_edits import apply_edits
from llamatch.artifact_guide import artifact_contents, contents_budget, mentioned
from llamatch.artifact_parser import ArtifactParser
from llamatch.artifact_stream import Known, known_artifacts
from llamatch.models import Conversation
from tests.conftest import StreamingASGITransport, log_in
from tests.test_artifact_detection import chat_requests, system_prompt
from tests.test_chat import add_provider, chat_events, text_of

pytestmark = pytest.mark.artifacts_on

PAGE = "<html>\n<h1>Menu</h1>\n<p>Alloco</p>\n<p>Garba</p>\n</html>"


# --- replacements -----------------------------------------------------------------------


def test_replacements_make_the_next_text_and_keep_the_rest():
    edit = (
        "<old>\n<h1>Menu</h1>\n</old>\n<new>\n<h1>Carte du soir</h1>\n</new>"
        "<old>Garba</old><new>Garba (1000 FCFA)</new>"
    )
    content, error = apply_edits(PAGE, edit, 3)
    assert error is None
    assert (
        content
        == "<html>\n<h1>Carte du soir</h1>\n<p>Alloco</p>\n<p>Garba (1000 FCFA)</p>\n</html>"
    )


@pytest.mark.parametrize(
    ("edit", "expected"),
    [
        (
            "<old>Attiéké</old><new>x</new>",
            "le texte à remplacer n°1 est introuvable dans la dernière version (v3)",
        ),
        (
            "<old>Menu</old><new>Carte</new><old><p></old><new><li></new>",
            "le texte à remplacer n°2 se trouve 2 fois",
        ),
        ("<old></old><new>x</new>", "le texte à remplacer n°1 est introuvable"),
        ("juste du texte", "aucun remplacement <old>…</old><new>…</new>"),
        # Checked in the text the previous replacements left: "Menu" is gone.
        ("<old>Menu</old><new>Carte</new><old>Menu</old><new>x</new>", "n°2 est introuvable"),
    ],
)
def test_a_refused_change_says_which_and_why(edit, expected):
    content, error = apply_edits(PAGE, edit, 3)
    assert content is None and error is not None and expected in error


def test_the_parser_tells_a_change_from_an_artifact():
    parser = ArtifactParser(("artifact", "artifact_edit"))
    events = []
    for piece in [
        "Voilà <artifact",
        '_edit id="art_a"><old>x</o',
        "ld><new>y</new></artifact_",
        "edit> fin",
    ]:
        events += parser.feed(piece)
    events += parser.flush()
    kinds = [e[0] for e in events]
    assert kinds[:2] == ["text", "start"] and kinds[-2:] == ["end", "text"]
    assert set(kinds[2:-2]) == {"delta"}
    assert events[1][1].tag == "artifact_edit" and events[1][1].get("id") == "art_a"
    assert "".join(e[1] for e in events if e[0] == "delta") == "<old>x</old><new>y</new>"


# --- what the model is given -------------------------------------------------------------


def test_named_and_open_artifacts_and_their_budget():
    known = {"art_a": Known("html", "A", 1), "art_b": Known("svg", "B", 2)}
    assert mentioned("Change @art_b et @art_zz, puis @art_b", "art_a", known) == ["art_b", "art_a"]
    assert mentioned("rien", None, known) == []
    assert contents_budget(None, None) == 60_000
    assert contents_budget(32_000, 2_000) == 60_000
    assert contents_budget(4_096, 4_000) == 4_000
    assert contents_budget(1_000_000, None) == 100_000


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


def ends(events) -> list[dict]:
    return [d for n, d in events if n == "artifact_end"]


async def page(alice, conversation_id, provider_id) -> str:
    found = await say(alice, conversation_id, provider_id, "crée une page")
    return ends(found)[0]["id"]


async def test_the_model_gets_the_latest_version_of_what_the_user_names(
    app, alice, conversation_id, provider_id
):
    art = await page(alice, conversation_id, provider_id)
    await alice.post(f"/api/artifacts/{art}/versions", json={"content": "<h1>Ma version</h1>"})
    other = ends(await say(alice, conversation_id, provider_id, "#chart"))[0]["id"]
    await say(alice, conversation_id, provider_id, f"Change le titre de @{art}")
    prompt = system_prompt(chat_requests(app)[-1])
    assert (
        f'<artifact_content id="{art}" type="html" title="Page de bienvenue" version="2">\n'
        "<h1>Ma version</h1>\n</artifact_content>" in prompt
    )
    assert f'<artifact_content id="{other}"' not in prompt
    assert "## Rules for html artifacts" in prompt  # a change of the named artifact's type
    # The one open in the panel, without naming it.
    await say(alice, conversation_id, provider_id, "Un titre plus court", open_artifact=other)
    request = chat_requests(app)[-1]
    prompt = system_prompt(request)
    # Written by the model: in full in the answer that wrote it (manual test of step 38).
    sent = "\n".join(str(m["content"]) for m in request["messages"][1:])
    assert f'<artifact id="{other}" type="chartjs" title="Ventes du trimestre">\n{{' in sent
    assert f'<artifact_content id="{other}"' not in prompt
    assert f'<artifact_content id="{art}"' not in prompt
    # Neither: no content.
    await say(alice, conversation_id, provider_id, "Merci")
    assert "<artifact_content" not in system_prompt(chat_requests(app)[-1])


async def test_a_long_artifact_is_cut_to_the_budget(app, alice, conversation_id, provider_id):
    art = await page(alice, conversation_id, provider_id)
    await alice.post(f"/api/artifacts/{art}/versions", json={"content": "x" * 5000})
    with Session(app.state.engine) as db:
        cid = db.exec(
            select(Conversation.id).where(Conversation.public_id == conversation_id)
        ).one()
        text = artifact_contents(db, [art], known_artifacts(db, cid), 4000)
    assert "x" * 4000 + "\n[… 1000 more characters not shown]" in text


async def test_a_targeted_change_makes_the_next_version(app, alice, conversation_id, provider_id):
    art = await page(alice, conversation_id, provider_id)
    before = (await alice.get(f"/api/artifacts/{art}")).json()["content"]
    found = await say(alice, conversation_id, provider_id, f"#cible @{art}")
    assert [(e["id"], e["version"]) for e in ends(found)] == [(art, 2)]
    assert f"[[artifact:{art}:v2]]" in text_of(found)
    after = (await alice.get(f"/api/artifacts/{art}")).json()
    assert after["author"] == "llm" and after["version"] == 2
    assert after["content"] == before.replace("<h1>Bonjour</h1>", "<h1>Bonjour — modifié</h1>")


async def test_a_refused_change_is_sent_back_once(app, alice, conversation_id, provider_id):
    art = await page(alice, conversation_id, provider_id)
    before = len(chat_requests(app))
    found = await say(alice, conversation_id, provider_id, f"#cible-ratee @{art}")
    assert len(chat_requests(app)) == before + 2
    fix = chat_requests(app)[-1]["messages"][-1]["content"]
    assert "le texte à remplacer n°1 est introuvable dans la dernière version (v1)" in fix
    assert "<old><h1>Texte absent</h1></old>" in fix  # what it wrote
    assert "Its latest version (v1), unchanged:\n<!DOCTYPE html>" in fix
    text = text_of(found)
    assert f"[[artifact:{art}:v1]]" in text and f"[[artifact:{art}:v2]]" in text
    assert "_Correction automatique de « Page de bienvenue » : le texte à remplacer n°1" in text
    assert "artifact_problems" not in dict(found)["assistant_end"]["metadata"]
    assert "— modifié</h1>" in (await alice.get(f"/api/artifacts/{art}")).json()["content"]


async def test_without_correction_the_refusal_stays_under_the_card(
    app, alice, conversation_id, provider_id
):
    art = await page(alice, conversation_id, provider_id)
    found = await say(alice, conversation_id, provider_id, f"#cible-ratee @{art}", autofix=False)
    assert ends(found) == []
    assert f"[[artifact:{art}:v1]]" in text_of(found)
    problems = dict(found)["assistant_end"]["metadata"]["artifact_problems"]
    assert (
        problems == [{"id": art, "version": 1, "error": problems[0]["error"]}]
        and "introuvable" in problems[0]["error"]
    )
    assert (await alice.get(f"/api/artifacts/{art}")).json()["version"] == 1


async def test_a_change_of_an_unknown_artifact_is_said(app, alice, conversation_id, provider_id):
    from llamatch.artifact_stream import ArtifactRecorder

    recorder = ArtifactRecorder(app.state.engine, 1, 1)
    out = recorder.feed('<artifact_edit id="art_nope"><old>a</old><new>b</new></artifact_edit>')
    assert out == [
        (
            "text",
            "\n\n_Modification impossible : l'artefact art_nope n'existe pas dans cette "
            "conversation._\n\n",
        )
    ]


async def test_a_manual_save_is_a_user_version(alice, conversation_id, provider_id):
    art = await page(alice, conversation_id, provider_id)
    saved = await alice.post(f"/api/artifacts/{art}/versions", json={"content": "<p>à la main</p>"})
    assert saved.status_code == 201
    assert (saved.json()["version"], saved.json()["author"]) == (2, "user")


# --- manual test of step 38 -------------------------------------------------------------


async def test_an_artifact_only_recalled_is_asked_again(app, alice, conversation_id, provider_id):
    """Asked to change @art_x, the model only wrote <artifact id="art_x" … />: nothing changed,
    so it is asked once to write the change."""
    art = await page(alice, conversation_id, provider_id)
    before = len(chat_requests(app))
    found = await say(alice, conversation_id, provider_id, f"@{art} #rappel ajoute juillet")
    assert len(chat_requests(app)) == before + 2
    fix = chat_requests(app)[-1]["messages"][-1]["content"]
    assert "tu as seulement rappelé l'artefact" in fix
    assert "Write only the artifacts listed here: the others are right" in fix
    assert f'<artifact id="{art}" version="1" />' in fix
    assert "Its latest version (v1), unchanged:\n<!DOCTYPE html>" in fix
    assert [(e["id"], e["version"]) for e in ends(found)] == [(art, 2)]
    # Without @ nor a change asked: a recall is just a recall.
    before = len(chat_requests(app))
    await say(alice, conversation_id, provider_id, "#rappel", open_artifact=art)
    assert len(chat_requests(app)) == before + 1


async def test_a_recall_without_correction_is_said_under_the_card(
    app, alice, conversation_id, provider_id
):
    art = await page(alice, conversation_id, provider_id)
    found = await say(alice, conversation_id, provider_id, f"@{art} #rappel", autofix=False)
    problems = dict(found)["assistant_end"]["metadata"]["artifact_problems"]
    assert [(p["id"], p["version"]) for p in problems] == [(art, 1)]


async def test_a_correction_writes_only_the_artifacts_in_question(app, alice, conversation_id):
    """Manual test of step 38: corrected, a local model wrote the good diagram again too (and
    worse). Only the artifacts asked for are kept."""
    from llamatch.artifact_stream import ArtifactRecorder
    from llamatch.models import Message, MessageRole, MessageStatus
    from tests.test_artifact_detection import conversation

    conv = conversation(app, conversation_id)
    with Session(app.state.engine) as db:
        answer = Message(
            conversation_id=conv.id,
            role=MessageRole.ASSISTANT,
            status=MessageStatus.STREAMING,
            content="",
        )
        db.add(answer)
        db.commit()
        answer_id = answer.id
    recorder = ArtifactRecorder(app.state.engine, conv.id, answer_id)
    recorder.feed('<artifact id="a" type="mermaid" title="Flux">flowchart LR\n a-->b</artifact>')
    recorder.feed('<artifact id="b" type="chartjs" title="Ventes">{"type": "bar"</artifact>')
    good, bad = list(recorder.known)
    recorder.only = {bad}
    out = recorder.feed(
        f'Corrigé.<artifact id="{good}" type="mermaid" title="Flux">flowchart LR\n a</artifact>'
        f'<artifact id="{bad}" type="chartjs" title="Ventes">{{"type": "bar", "data": {{}}}}'
        f'</artifact><artifact id="{good}" version="1" />'
    )
    assert ("text", "Corrigé.") in out
    assert [o[2]["id"] for o in out if o[0] == "event" and o[1] == "artifact_end"] == [bad]
    assert recorder.known[good].latest == 1 and recorder.known[bad].latest == 2


async def test_a_change_asked_but_not_written_is_asked_again(
    app, alice, conversation_id, provider_id
):
    """The model may also answer with only text (or copy the note of the history)."""
    art = await page(alice, conversation_id, provider_id)
    before = len(chat_requests(app))
    found = await say(alice, conversation_id, provider_id, f"@{art} #consignes ajoute juillet")
    assert len(chat_requests(app)) == before + 2
    fix = chat_requests(app)[-1]["messages"][-1]["content"]
    assert "tu n'en as écrit aucune nouvelle version" in fix
    assert f'Opening tag to use: <artifact id="{art}" type="html" title="Page de bienvenue">' in fix
    assert "What you wrote:\n(no artifact)" in fix
    assert [(e["id"], e["version"]) for e in ends(found)] == [(art, 2)]
    # A question is not a change.
    before = len(chat_requests(app))
    await say(alice, conversation_id, provider_id, f"@{art} #consignes qu'en penses-tu ?")
    assert len(chat_requests(app)) == before + 1


async def test_a_refused_edit_of_a_target_is_said_once(app, alice, conversation_id, provider_id):
    """Manual test of step 38: an empty <artifact_edit> was reported twice (refused, and
    « no new version »)."""
    art = await page(alice, conversation_id, provider_id)
    found = await say(
        alice, conversation_id, provider_id, f"@{art} #cible-ratee change le titre", autofix=False
    )
    problems = dict(found)["assistant_end"]["metadata"]["artifact_problems"]
    assert len(problems) == 1 and "introuvable" in problems[0]["error"]


async def test_the_last_version_written_goes_back_in_full_in_its_answer(
    app, alice, conversation_id, provider_id
):
    """Manual test of step 38: with only self-closing tags in its past answers, Qwen answered
    "change it" with such a tag 11 times out of 15. Its last version goes back as written."""
    art = await page(alice, conversation_id, provider_id)
    await say(alice, conversation_id, provider_id, f"@{art} #cible change le titre")
    request = chat_requests(app)[-1]
    past = request["messages"][-2]
    assert past["role"] == "assistant"
    assert (
        f'<artifact id="{art}" type="html" title="Page de bienvenue">\n<!DOCTYPE html>'
        in (past["content"])
    )
    assert "<artifact_content" not in system_prompt(request)  # not twice
    # Not named: a self-closing tag, as before.
    await say(alice, conversation_id, provider_id, "#consignes")
    assert "<!DOCTYPE html>" not in chat_requests(app)[-1]["messages"][-2]["content"]


def test_only_the_last_reference_of_an_answer_goes_back():
    from llamatch.artifact_stream import Known, for_model

    known = {"art_aaaaaa": Known("svg", "L", 2)}
    text = "[[artifact:art_aaaaaa:v1]]\n\n_Correction automatique…_\n\n[[artifact:art_aaaaaa:v2]]"
    sent = for_model(text, known, {"art_aaaaaa": (2, "<svg/>")})
    assert sent == (
        '\n\n_Correction automatique…_\n\n<artifact id="art_aaaaaa" type="svg" title="L">\n'
        "<svg/>\n</artifact>"
    )
