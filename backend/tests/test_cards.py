# ruff: noqa: F811 (fixtures imported from test_artifact_detection)
"""Structured cards (step 39a): schemas, the <card> tag, the show_card tool, the correction."""

import json

import pytest

from llamatch import cards
from tests.test_artifact_detection import alice, conversation_id, provider_id  # noqa: F401
from tests.test_chat import chat_events, text_of

pytestmark = pytest.mark.artifacts_on

QUIZ = {
    "title": "Capitales",
    "questions": [
        {
            "question": "Côte d'Ivoire ?",
            "options": ["Abidjan", "Yamoussoukro"],
            "correct": "Yamoussoukro",
        }
    ],
}
RECIPE = {
    "title": "Alloco",
    "servings": 4,
    "ingredients": [{"name": "plantain", "quantity": 4}],
    "steps": [{"text": "Frire", "minutes": 8}],
}
CHART = {
    "title": "Ventes",
    "type": "bar",
    "labels": ["J", "F"],
    "series": [{"name": "V", "values": [1, 2]}],
}


def test_valid_cards_pass_as_written():
    for kind, data in (("quiz", QUIZ), ("recipe", RECIPE), ("chart", CHART)):
        checked, error = cards.check(kind, data)
        assert error is None, error
        assert checked["title"] == data["title"]
    scatter = {
        "title": "N",
        "type": "scatter",
        "series": [{"name": "s", "points": [{"x": 1, "y": 2}]}],
    }
    assert cards.check("chart", scatter)[1] is None


@pytest.mark.parametrize(
    ("kind", "data", "expected"),
    [
        (
            "quiz",
            {**QUIZ, "questions": [{**QUIZ["questions"][0], "correct": "Bouaké"}]},
            "questions[0].correct absent des options",
        ),
        (
            "quiz",
            {
                **QUIZ,
                "questions": [{**QUIZ["questions"][0], "options": ["A", "A"], "correct": "A"}],
            },
            "questions[0].options contient deux fois",
        ),
        ("quiz", {"title": "Q", "questions": []}, "questions"),
        ("quiz", {**QUIZ, "couleur": "rouge"}, "couleur"),
        ("recipe", {**RECIPE, "servings": 0}, "servings"),
        ("recipe", {**RECIPE, "steps": [{"text": "x", "minutes": -1}]}, "steps[0].minutes"),
        (
            "chart",
            {**CHART, "series": [{"name": "V", "values": [1]}]},
            "series[0].values : 1 valeurs pour 2 étiquettes",
        ),
        ("chart", {**CHART, "labels": None}, "labels absent"),
        (
            "chart",
            {"title": "N", "type": "scatter", "series": [{"name": "s"}]},
            "series[0].points absent",
        ),
        ("chart", {**CHART, "type": "pie"}, "type"),
        ("meteo", {}, "type de carte « meteo » inconnu"),
    ],
)
def test_invalid_cards_say_where(kind, data, expected):
    checked, error = cards.check(kind, data)
    assert checked is None
    assert expected in error


def test_the_tool_schema_gathers_every_kind():
    tool = cards.card_tool()
    schema = tool.parameters
    assert schema["properties"]["kind"]["enum"] == [
        "quiz",
        "recipe",
        "chart",
        "comparison",
        "email",
        "steps",
    ]
    assert {"Quiz", "Recipe", "Chart", "QuizQuestion", "Comparison", "Email", "Steps"} <= set(
        schema["$defs"]
    )
    # llama.cpp's grammar does not know propertyNames: never in the schema.
    assert "propertyNames" not in json.dumps(schema)
    json.dumps(schema)  # sendable as is


def test_past_cards_go_back_to_the_model_as_a_short_tag():
    text = "Voici." + cards.block("quiz", QUIZ) + "Fin."
    assert cards.for_model(text) == 'Voici.\n\n<card kind="quiz" title="Capitales" />\n\nFin.'


def blocks(text: str) -> list[tuple[str, dict]]:
    return [(m.group(1), json.loads(m.group(2))) for m in cards.BLOCK.finditer(text)]


async def test_a_card_tag_becomes_a_card(app, alice, conversation_id, provider_id):
    events = await chat_events(alice, conversation_id, "#quiz", provider_id, model="fake-artifact")
    text = text_of(events)
    found = blocks(text)
    assert [kind for kind, _ in found] == ["quiz"]
    assert found[0][1]["questions"][0]["correct"] == "Yamoussoukro"
    assert "<card" not in text
    # The system prompt had the rules; the model sees the card again as a short tag.
    await chat_events(alice, conversation_id, "#consignes", provider_id, model="fake-artifact")
    from tests.test_artifact_edits import chat_requests

    request = chat_requests(app)[-1]
    assert "# Cards" in request["messages"][0]["content"]
    assert (
        '<card kind="quiz" title="Capitales d&#x27;Afrique de l&#x27;Ouest" />'
        in request["messages"][2]["content"]
    )


async def test_an_invalid_card_is_corrected_once(app, alice, conversation_id, provider_id):
    from tests.test_artifact_edits import chat_requests

    before = len(chat_requests(app))
    events = await chat_events(
        alice, conversation_id, "#quiz-casse", provider_id, model="fake-artifact"
    )
    assert len(chat_requests(app)) == before + 2
    fix = chat_requests(app)[-1]["messages"][-1]["content"]
    assert "these cards cannot be shown" in fix
    assert '- card quiz ("Quiz à corriger"): questions[0].correct absent des options' in fix
    text = text_of(events)
    assert "Correction automatique de « Quiz à corriger »" in text
    assert [d["questions"][0]["options"] for _, d in blocks(text)] == [["Kara", "Lomé", "Sokodé"]]


async def test_without_correction_the_problem_is_said(app, alice, conversation_id, provider_id):
    events = await chat_events(
        alice, conversation_id, "#quiz-casse", provider_id, model="fake-artifact", autofix=False
    )
    text = text_of(events)
    assert "Carte « Quiz à corriger » impossible à afficher : questions[0].correct absent" in text
    assert blocks(text) == []


async def test_switched_off_no_rules_and_no_card(app, alice, conversation_id, provider_id):
    from tests.test_artifact_edits import chat_requests

    events = await chat_events(
        alice, conversation_id, "#quiz", provider_id, model="fake-artifact", cards=False
    )
    assert "# Cards" not in chat_requests(app)[-1]["messages"][0]["content"]
    assert blocks(text_of(events)) == []
    detail = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert detail["cards_enabled"] is False


async def test_the_same_card_comes_by_the_tool(
    app,
    alice,
    admin_client,
    conversation_id,
    provider_id,
):
    by_tag = blocks(
        text_of(
            await chat_events(alice, conversation_id, "#quiz", provider_id, model="fake-artifact")
        )
    )
    from tests.test_tools import enable_tools

    await enable_tools(admin_client, provider_id, auto=False)  # show_card runs without asking
    events = await chat_events(alice, conversation_id, "#carte", provider_id, model="fake-tools")
    by_tool = blocks(text_of(events))
    assert by_tool == by_tag
    ends = [d for n, d in events if n == "tool_call_end"]
    assert ends and ends[0]["name"] == "show_card" and ends[0]["status"] == "success"


async def test_the_card_is_kept_in_the_json_export(app, alice, conversation_id, provider_id):
    from tests.test_export import VALIDATOR

    await chat_events(alice, conversation_id, "#recette", provider_id, model="fake-artifact")
    response = await alice.get(f"/api/conversations/{conversation_id}/export?format=json")
    exported = response.json()
    VALIDATOR.validate(exported)
    answer = exported["messages"][-1]["content"]
    assert [(kind, data["servings"]) for kind, data in blocks(answer)] == [("recipe", 4)]


# --- step 39b: comparison, e-mail, steps ---------------------------------------------------

COMPARISON = {
    "title": "Cuissons",
    "items": [
        {"name": "Vapeur", "attributes": {"Durée": "10 min", "Gras": False}},
        {"name": "Friture", "attributes": {"Durée": "5 min", "Gras": True}},
    ],
}
EMAIL = {
    "title": "Report",
    "variants": [{"label": "Formel", "subject": "Report", "body": "Bonjour"}],
}
STEPS = {
    "title": "Installer",
    "steps": [{"title": "Docker", "text": "Installer Docker"}, {"title": "Lancer"}],
}


def test_valid_layout_cards_pass():
    for kind, data in (("comparison", COMPARISON), ("email", EMAIL), ("steps", STEPS)):
        checked, error = cards.check(kind, data)
        assert error is None, error
        assert checked == data  # nothing lost, attributes in their order
    assert list(cards.check("comparison", COMPARISON)[0]["items"][0]["attributes"]) == [
        "Durée",
        "Gras",
    ]


def item(name, attributes):
    return {"name": name, "attributes": attributes}


@pytest.mark.parametrize(
    ("kind", "data", "expected"),
    [
        (
            "comparison",
            {"title": "C", "items": [item("A", {"x": "1", "y": True}), item("B", {"x": "2"})]},
            "items[1].attributes : mêmes attributs que le premier élément, "
            "dans le même ordre (x, y)",
        ),
        (
            "comparison",
            {
                "title": "C",
                "items": [item("A", {"x": "1", "y": True}), item("B", {"y": False, "x": "2"})],
            },
            "items[1].attributes : mêmes attributs",
        ),
        (
            "comparison",
            {"title": "C", "items": [item("A", {"x": "1"}), item("A", {"x": "2"})]},
            "items contient deux fois le même nom",
        ),
        ("comparison", {"title": "C", "items": [item("A", {"x": "1"})]}, "items"),
        (
            "comparison",
            {"title": "C", "items": [item("A", {"": "1"}), item("B", {"": "2"})]},
            "nom d'attribut",
        ),
        (
            "comparison",
            {"title": "C", "items": [item("A", {"x": 3}), item("B", {"x": "2"})]},
            "items[0].attributes.x",
        ),
        ("email", {"title": "E", "variants": []}, "variants"),
        ("email", {"title": "E", "variants": [EMAIL["variants"][0]] * 4}, "variants"),
        ("email", {"title": "E", "variants": [{"subject": "S"}]}, "variants[0].body"),
        ("steps", {"title": "S", "steps": []}, "steps"),
        ("steps", {"title": "S", "steps": [{"text": "sans titre"}]}, "steps[0].title"),
    ],
)
def test_invalid_layout_cards_say_where(kind, data, expected):
    checked, error = cards.check(kind, data)
    assert checked is None
    assert expected in error


async def test_ticked_steps_are_kept_with_the_answer(
    app, alice, conversation_id, provider_id, other_user_client
):
    await chat_events(alice, conversation_id, "#quiz", provider_id, model="fake-artifact")
    await chat_events(alice, conversation_id, "#etapes", provider_id, model="fake-artifact")
    detail = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    answer = detail["messages"][-1]
    assert [kind for kind, _ in blocks(answer["content"])] == ["steps"]
    url = f"/api/messages/{answer['id']}/cards/0/checks"
    response = await alice.put(url, json={"checked": [True, False, True]})
    assert response.status_code == 204, response.text
    # After a reload: the boxes are there.
    detail = (await alice.get(f"/api/conversations/{conversation_id}")).json()
    assert detail["messages"][-1]["metadata"]["card_checks"] == {"0": [True, False, True]}
    # Not as many boxes as steps, no such card, a quiz: refused.
    assert (await alice.put(url, json={"checked": [True]})).status_code == 422
    assert (
        await alice.put(url.replace("/0/", "/1/"), json={"checked": [True] * 3})
    ).status_code == 422
    quiz = detail["messages"][-3]
    assert blocks(quiz["content"])[0][0] == "quiz"
    quiz_url = f"/api/messages/{quiz['id']}/cards/0/checks"
    assert (await alice.put(quiz_url, json={"checked": [True]})).status_code == 422
    # Someone else's answer: not found.
    assert (await other_user_client.put(url, json={"checked": [True] * 3})).status_code == 404


def test_cards_are_numbered_across_tool_rounds():
    meta = {"tool_rounds": [{"content": "Voici." + cards.block("steps", STEPS), "calls": []}]}
    texts = cards.answer_texts(
        "Fin." + cards.block("quiz", QUIZ) + cards.block("steps", STEPS), meta
    )
    assert cards.steps_count(texts, 0) == 2
    assert cards.steps_count(texts, 1) is None  # the quiz
    assert cards.steps_count(texts, 2) == 2
    assert cards.steps_count(texts, 3) is None


def test_cards_come_first_and_win_over_a_chartjs_artifact():
    """Step 39b: with the cards last, Qwen chose the right card 5 times out of 12 ordinary
    requests; first, as a decision list, 11 or 12 out of 12."""
    from llamatch import artifact_guides as g

    text = g.instructions(
        g.modules_for("fais-moi un graphique des ventes"), visuals=True, cards=True
    )
    assert text.startswith("# Cards\n")
    assert text.index("# Cards") < text.index("# Artifacts") < text.index("# Visuals")
    assert "write, draft or answer an e-mail" in text
    # The chartjs rules come with the note that a simple chart is a card, before them.
    assert text.index(g.CHART_CARD_FIRST) < text.index("## Rules for chartjs artifacts")
    # Every kind is named in the way to write a card.
    assert "(the kind: quiz, recipe, chart, comparison, email, steps)" in text
    # Cards switched off: neither the rules nor the note.
    off = g.instructions(g.modules_for("fais-moi un graphique des ventes"), visuals=True)
    assert "# Cards" not in off and g.CHART_CARD_FIRST not in off
