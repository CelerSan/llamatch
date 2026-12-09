"""Step 36: the artifact instructions stay short; the detailed rules of a type (with a complete
example) come only when the user's message calls for them, or when the model asks for them
with the read_artifact_guide tool (runs without asking by default)."""

import re

import pytest
from httpx import AsyncClient

from llamatch.artifact_guides import (
    MODULES,
    TYPE_MODULE,
    base,
    guide_tool,
    instructions,
    module,
    modules_for,
)
from llamatch.chat import ToolSession
from llamatch.tools import ToolError, ToolRegistry
from tests.conftest import StreamingASGITransport, log_in
from tests.test_artifact_detection import chat_requests, system_prompt
from tests.test_chat import add_provider, chat_events, send, text_of
from tests.test_tools import enable_tools

pytestmark = pytest.mark.artifacts_on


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


@pytest.mark.parametrize(
    ("message", "latest", "expected"),
    [
        ("Bonjour, comment vas-tu ?", None, []),
        ("Fais-moi un graphique des ventes", None, ["chart"]),
        ("Un diagramme Mermaid du processus de commande", None, ["mermaid"]),
        ("Dessine un schéma du circuit", None, ["mermaid", "svg", "visual"]),  # 36a
        ("Explique-moi le cycle de l'eau avec un schéma", None, ["mermaid", "visual"]),
        ("Un widget interactif pour les intérêts", None, ["visual"]),
        ("Make a bar chart of the sales", None, ["chart"]),
        ("Un nuage de points prix / ventes", None, ["vegalite"]),
        ("Une tabla de precios", None, ["table"]),
        ("Crée une page web avec une calculatrice", None, ["html"]),
        ("Ajoute une colonne « stock »", "table", ["table"]),  # a change: the latest's type
        ("Ajoute une colonne « stock »", "code", []),  # no module for that type
        ("Merci beaucoup", "chartjs", []),  # not a change
        ("refais le 2", "chartjs", ["chart"]),  # a redo is a change (manual test of step 36)
        ("Redo it with other colours", "mermaid", ["mermaid"]),
        ("Erstelle eine Grafik", None, ["chart"]),
        ("Un composant React pour compter les couverts", None, ["react"]),  # step 37
        ("Write a JSX component with a counter", None, ["react"]),
        ("Ajoute un bouton « remettre à zéro »", "react", ["react"]),
    ],
)
def test_modules_called_for_by_the_message(message, latest, expected):
    assert modules_for(message, latest) == expected


def test_the_base_is_short_and_every_module_has_a_complete_example():
    assert base().startswith("# Artifacts\n")
    assert len(base()) < 4000
    for name in MODULES:
        text = module(name)
        if name == "visual":  # step 36a: a visual, not an artifact
            assert text.startswith("## Rules for visuals") and "Complete example" in text
            assert re.search(r'<visual title="\w+">', text) and "sendPrompt(" in text
            assert text.rstrip().endswith("</visual>")
            continue
        assert text.startswith("## Rules for ")
        assert "Complete example" in text
        artifact_type = next(t for t, m in TYPE_MODULE.items() if m == name)
        assert re.search(rf'<artifact id="art_\w+" type="{artifact_type}" title="[^"]+">', text)
        assert text.rstrip().endswith("</artifact>")
        assert "cdn" not in text.lower().replace("no cdn", "")  # never suggests a CDN


def test_the_base_says_a_redo_is_written_in_full():
    # Manual test of step 36: Qwen answered « refais le 2 » with a bare self-closing tag.
    assert "Answering with only the self-closing form changes nothing" in base()


def test_instructions_put_the_modules_after_the_base_and_before_the_list():
    text = instructions(["chart"], '- <artifact id="art_a" />', tools=True)
    assert (
        text.index("# Artifacts")
        < text.index("## Rules for chartjs")
        < text.index("Artifacts of this conversation")
    )
    assert "read_artifact_guide" in text
    assert "## Rules for" not in instructions([], "", tools=False)
    assert "read_artifact_guide" not in instructions([], "", tools=False)


async def test_the_guide_tool_returns_the_modules_asked_for():
    tool = guide_tool()
    assert tool.parameters["properties"]["modules"]["items"]["enum"] == list(MODULES)
    text = await tool.run({"modules": ["mermaid", "chart", "mermaid"]})
    assert text.count("## Rules for mermaid") == 1 and "## Rules for chartjs" in text
    with pytest.raises(ToolError, match="Module inconnu"):
        await tool.run({"modules": ["powerpoint"]})


def test_the_guide_tool_runs_without_asking_by_default():
    registry = ToolRegistry()
    registry.add(guide_tool())
    session = ToolSession(registry=registry)
    assert session.needs_approval("read_artifact_guide") is False
    assert session.needs_approval("calculator") is True  # the others still ask


async def test_administration_lists_it_and_can_make_it_ask(admin_client):
    tools = {t["name"]: t for t in (await admin_client.get("/api/admin/tools")).json()}
    guide = tools["read_artifact_guide"]
    assert guide["mode"] == "auto" and guide["group"] == "Artefacts"
    changed = await admin_client.put(
        "/api/admin/tools/read_artifact_guide", json={"mode": "confirm"}
    )
    assert changed.json()["mode"] == "confirm"
    back = await admin_client.put("/api/admin/tools/read_artifact_guide", json={"mode": "auto"})
    assert back.json()["mode"] == "auto"


async def test_an_ordinary_message_gets_only_the_short_instructions(
    app, alice, conversation_id, provider_id
):
    events = await chat_events(
        alice, conversation_id, "#consignes", provider_id, model="fake-artifact"
    )
    assert "règles détaillées reçues : aucune" in text_of(events)
    system = system_prompt(chat_requests(app)[-1])
    assert "# Artifacts" in system and "## Rules for" not in system


async def test_a_chart_request_gets_the_chart_rules(app, alice, conversation_id, provider_id):
    events = await chat_events(
        alice,
        conversation_id,
        "#consignes fais un graphique et un tableau",
        provider_id,
        model="fake-artifact",
    )
    assert "règles détaillées reçues : chartjs, table" in text_of(events)


async def test_a_change_gets_the_rules_of_the_latest_artifact(
    app, alice, conversation_id, provider_id
):
    await chat_events(alice, conversation_id, "#mermaid", provider_id, model="fake-artifact")
    events = await chat_events(
        alice, conversation_id, "#consignes modifie-le", provider_id, model="fake-artifact"
    )
    assert "règles détaillées reçues : mermaid" in text_of(events)


async def test_the_tool_is_offered_only_with_artifacts_or_visuals_on(app, admin_client):
    pid = add_provider(app)
    await enable_tools(admin_client, pid)
    cid = (await admin_client.post("/api/conversations", json={"title": "Essai"})).json()["id"]
    await send(admin_client, cid, "Bonjour", pid, model="fake-tools")
    request = chat_requests(app)[-1]
    assert "read_artifact_guide" in [t["function"]["name"] for t in request["tools"]]
    assert "call the read_artifact_guide tool" in system_prompt(request)

    cid = (await admin_client.post("/api/conversations", json={"title": "Sans"})).json()["id"]
    await send(
        admin_client, cid, "Bonjour", pid, model="fake-tools", artifacts=False, visuals=False
    )
    request = chat_requests(app)[-1]
    assert "read_artifact_guide" not in [t["function"]["name"] for t in request["tools"]]
