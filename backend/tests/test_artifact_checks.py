"""Step 36b: artifacts checked when their tag closes, and sent back once to the model with the
exact error; Mermaid is checked by the browser."""

import asyncio

import pytest
from httpx import AsyncClient

from llamatch import chat as chat_module
from llamatch.artifact_checks import FIX_MARKER, check
from tests.conftest import StreamingASGITransport, log_in
from tests.test_artifact_detection import chat_requests
from tests.test_chat import add_provider, chat_events, parse_sse, text_of

pytestmark = pytest.mark.artifacts_on


@pytest.mark.parametrize(
    ("kind", "content", "expected"),
    [
        ("chartjs", '{"type": "bar", "data": {}}', None),
        (
            "chartjs",
            '{"type": "bar",\n "data": {} "x": 1}',
            "le JSON est invalide ligne 2, colonne",
        ),
        ("chartjs", '{"data": {}}', "doit contenir « type » et « data »"),
        ("vegalite", '{"mark": "point"}', None),
        ("vegalite", "[1]", "doit être un objet JSON"),
        ("svg", '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', None),
        ("svg", "<svg><g></svg>", "le SVG est mal formé ligne 1, colonne"),
        ("svg", "<div/>", "l'élément principal doit être <svg>"),
        ("svg", '<!DOCTYPE x [<!ENTITY a "aaaa">]><svg>&a;</svg>', None),
        ("table", "Plat,Prix\nAlloco,1500\nGarba,1000", None),
        ("table", 'Plat;Prix\n"Poisson; braisé";4500', None),
        (
            "table",
            "Plat,Prix\nAlloco,1500,trop\n",
            "le CSV est irrégulier ligne 2 : 3 colonnes au lieu de 2",
        ),
        ("table", '[{"a": 1}]', None),
        ("table", '{"x": 1}', "un tableau JSON doit être"),
        ("table", "| a | b |\n|---|---|\n| 1 | 2 |", None),
        ("table", "  ", "le tableau est vide"),
        ("html", "<h1>Bonjour</h1><script>1</script>", None),
        (
            "html",
            '<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>',
            "ressource extérieure (https://cdn.jsdelivr.net/npm/chart.js)",
        ),
        (
            "html",
            "<link rel=stylesheet href=//fonts.googleapis.com/css>",
            "//fonts.googleapis.com/css",
        ),
        ("html", "<style>@import url('https://x.org/a.css');</style>", "https://x.org/a.css"),
        ("mermaid", "n'importe quoi", None),  # checked by the browser
        ("react", "<div>", None),  # checked by the browser (step 37)
        # Mini-applications (step 37): an html artifact written as JSON files.
        ("html", '{"files": {"index.html": "<p>a</p>", "app.js": "1"}}', None),
        ("html", '{"files": {"page.html": "<p>a</p>"}}', None),  # its only page
        ("html", '{"files": {"index.html": "<p>a</p>",}}', "le JSON est invalide ligne 1"),
        ("html", '{"files": ["index.html"]}', "une mini-application doit être"),
        ("html", '{"files": {"index.html": 3}}', "une mini-application doit être"),
        ("html", '{"files": {"app.js": "1"}}', "il manque le fichier index.html"),
        (
            "html",
            '{"files": {"index.html": "<script src=\\"https://cdn.x.org/a.js\\"></script>"}}',
            "ressource extérieure (https://cdn.x.org/a.js)",
        ),
        ("markdown", "# Titre", None),
    ],
)
def test_checks(kind, content, expected):
    found = check(kind, content)
    if expected is None:
        assert found is None
    else:
        assert found is not None and expected in found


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


def ends(events) -> list[dict]:
    return [d for n, d in events if n == "artifact_end"]


async def test_a_broken_artifact_is_corrected_once(app, alice, conversation_id, provider_id):
    before = len(chat_requests(app))
    found = await say(alice, conversation_id, provider_id, "#casse-json")
    assert len(chat_requests(app)) == before + 2  # the answer, then one correction
    fix = chat_requests(app)[-1]["messages"]
    assert fix[-1]["role"] == "user" and fix[-1]["content"].startswith(FIX_MARKER)
    assert "le JSON est invalide ligne 1, colonne" in fix[-1]["content"]
    assert '"labels": ["Janvier", "Février"] "datasets"' in fix[-1]["content"]  # what it wrote
    assert fix[-2]["role"] == "assistant"
    assert "tools" not in chat_requests(app)[-1]
    first, second = ends(found)  # the same artifact, version 1 then 2
    assert (first["id"], first["version"]) == (second["id"], 1) and second["version"] == 2
    answer = text_of(found)
    assert "_Correction automatique de « Ventes à corriger » : le JSON est invalide" in answer
    assert answer.count("[[artifact:") == 2
    metadata = dict(found)["assistant_end"]["metadata"]
    assert metadata["autofix"][0]["version"] == 1 and "artifact_problems" not in metadata
    artifact_id = ends(found)[0]["id"]
    latest = (await alice.get(f"/api/artifacts/{artifact_id}")).json()
    assert latest["version"] == 2 and check("chartjs", latest["content"]) is None


async def test_never_a_second_correction(app, alice, conversation_id, provider_id):
    before = len(chat_requests(app))
    found = await say(alice, conversation_id, provider_id, "#casse-json-toujours")
    assert len(chat_requests(app)) == before + 2
    problems = dict(found)["assistant_end"]["metadata"]["artifact_problems"]
    assert [(p["version"], "JSON est invalide" in p["error"]) for p in problems] == [(2, True)]


async def test_switched_off_the_problem_is_only_kept(app, alice, conversation_id, provider_id):
    before = len(chat_requests(app))
    found = await say(alice, conversation_id, provider_id, "#casse-json", autofix=False)
    assert len(chat_requests(app)) == before + 1
    assert "Correction automatique" not in text_of(found)
    metadata = dict(found)["assistant_end"]["metadata"]
    assert metadata["artifact_problems"][0]["version"] == 1 and "autofix" not in metadata
    saved = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert saved["autofix_enabled"] is False


async def test_good_artifacts_are_left_alone(app, alice, conversation_id, provider_id):
    before = len(chat_requests(app))
    found = await say(alice, conversation_id, provider_id, "#chart", checks=True)
    assert len(chat_requests(app)) == before + 1
    assert "check" not in ends(found)[0]
    assert "artifact_problems" not in dict(found)["assistant_end"]["metadata"]


# --- Mermaid, checked by the browser ----------------------------------------------------


async def start(alice, conversation_id, provider_id, text):
    return asyncio.create_task(
        alice.post(
            f"/api/conversations/{conversation_id}/messages",
            json={
                "content": text,
                "provider_id": provider_id,
                "model": "fake-artifact",
                "checks": True,
            },
        )
    )


async def waiting_check(app, task):
    for _ in range(500):
        if app.state.artifact_checks.waiting:
            return next(iter(app.state.artifact_checks.waiting))
        if task.done():
            raise AssertionError(f"nothing waited for the browser: {task.result().text}")
        await asyncio.sleep(0.01)
    raise AssertionError("no check is waited for")


async def test_the_browser_finds_a_mermaid_error(app, alice, conversation_id, provider_id):
    task = await start(alice, conversation_id, provider_id, "#casse-mermaid")
    message_id, artifact_id, version = await waiting_check(app, task)
    sent = await alice.post(
        f"/api/messages/{message_id}/artifact-checks",
        json={"artifact_id": artifact_id, "version": version, "error": "Parse error on line 3"},
    )
    assert sent.status_code == 204
    found = parse_sse((await task).text)
    assert ends(found)[0]["check"] == "mermaid"
    assert "_Correction automatique de « Flux à corriger » : Parse error on line 3_" in text_of(
        found
    )
    assert [e["version"] for e in ends(found)] == [1, 2]
    assert "Parse error on line 3" in chat_requests(app)[-1]["messages"][-1]["content"]
    # The corrected version is checked too; no answer from the browser: nothing more.
    assert not app.state.artifact_checks.waiting


async def test_a_good_diagram_or_no_answer_changes_nothing(
    app, monkeypatch, alice, conversation_id, provider_id
):
    task = await start(alice, conversation_id, provider_id, "#mermaid")
    message_id, artifact_id, version = await waiting_check(app, task)
    await alice.post(
        f"/api/messages/{message_id}/artifact-checks",
        json={"artifact_id": artifact_id, "version": version, "error": None},
    )
    found = parse_sse((await task).text)
    assert "Correction automatique" not in text_of(found)
    monkeypatch.setattr(chat_module, "CHECK_TIMEOUT", 0.2)
    before = len(chat_requests(app))
    found = parse_sse(
        (await (await start(alice, conversation_id, provider_id, "#casse-mermaid"))).text
    )
    assert len(chat_requests(app)) == before + 1  # the browser never answered
    assert not app.state.artifact_checks.waiting


async def test_react_components_are_checked_by_the_browser(
    app, alice, conversation_id, provider_id
):
    """Step 37: a component that does not compile is corrected like a broken diagram."""
    task = await start(alice, conversation_id, provider_id, "#react-casse")
    message_id, artifact_id, version = await waiting_check(app, task)
    await alice.post(
        f"/api/messages/{message_id}/artifact-checks",
        json={"artifact_id": artifact_id, "version": version, "error": "Unexpected token (2:43)"},
    )
    found = parse_sse((await task).text)
    assert ends(found)[0]["check"] == "react"
    assert "Correction automatique de « Compteur à corriger » : Unexpected token" in text_of(found)
    assert [e["version"] for e in ends(found)] == [1, 2]


async def test_without_the_browser_nothing_is_awaited(app, alice, conversation_id, provider_id):
    found = await say(alice, conversation_id, provider_id, "#casse-mermaid")
    assert "check" not in ends(found)[0]


async def test_checks_of_another_users_answer_are_refused(app, alice, conversation_id, provider_id):
    found = await say(alice, conversation_id, provider_id, "#chart")
    message_id = dict(found)["assistant_end"]["id"]
    async with AsyncClient(transport=StreamingASGITransport(app), base_url="http://test") as c:
        bob = await log_in(c, app, "bob", "user")
        refused = await bob.post(
            f"/api/messages/{message_id}/artifact-checks",
            json={"artifact_id": "art_x", "version": 1, "error": "x"},
        )
    assert refused.status_code == 404
