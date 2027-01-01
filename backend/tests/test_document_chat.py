"""Step 48: answers based on the documents of the workspace, with their sources."""

import json

import pytest

from llamatch.document_sources import cited_numbers, is_follow_up, without_citations
from tests.test_chat import add_provider, chat_events, parse_sse, text_of
from tests.test_document_index import by_provider, index_with
from tests.test_document_search import CONTRACT, FILES, filled
from tests.test_tools import SETTINGS, enable_tools, requests
from tests.test_workspace_documents import read, send_file

QUESTION = "Quel est le préavis de résiliation ?"


async def new_chat(client, workspace: str) -> str:
    response = await client.post(
        "/api/conversations", json={"title": "Test", "workspace_id": workspace}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def last_answer(client, conversation: str) -> dict:
    return (await client.get(f"/api/conversations/{conversation}")).json()["messages"][-1]


@pytest.fixture
async def library(app, user_client):
    """alice's workspace with three documents: (provider id, workspace id, documents' ids)."""
    pid = add_provider(app)
    workspace, ids = await filled(app, user_client, pid, FILES)
    return pid, workspace, ids


@pytest.fixture
async def on_demand(user_client, admin_client, library):
    """The same, searched by the model itself."""
    pid, workspace, ids = library
    await enable_tools(admin_client, pid)
    response = await index_with(user_client, workspace, by_provider(pid, use="tool"))
    assert response.status_code == 200, response.text
    return library


def search_call(query: str) -> str:
    return f"#outil search_documents {json.dumps({'query': query})}"


async def test_the_passages_go_with_the_question(app, user_client, library):
    pid, workspace, ids = library
    chat = await new_chat(user_client, workspace)
    events = await chat_events(user_client, chat, QUESTION, pid)
    sent = requests(app)[-1]["messages"]
    assert sent[-1]["role"] == "user"
    assert f"[1] contrat.txt\n{CONTRACT}" in sent[-1]["content"]
    assert sent[-1]["content"].endswith(QUESTION)
    assert "[1][3]" in sent[-1]["content"]  # how to cite

    names = [name for name, _ in events]
    assert names.index("assistant_start") < names.index("sources") < names.index("content_delta")
    sources = dict(events)["sources"]["sources"]
    assert sources[0]["n"] == 1
    assert (sources[0]["name"], sources[0]["document_id"]) == ("contrat.txt", ids["contrat.txt"])
    assert (sources[0]["text"], sources[0]["start"], sources[0]["page"]) == (CONTRACT, 0, None)
    # Kept with the answer; the question is saved as it was written.
    conversation = (await user_client.get(f"/api/conversations/{chat}")).json()
    assert conversation["messages"][-1]["metadata"]["sources"] == sources
    assert conversation["messages"][0]["content"] == QUESTION


async def test_nothing_is_added_when_nothing_matches(app, user_client, library):
    pid, workspace, _ = library
    chat = await new_chat(user_client, workspace)
    events = await chat_events(user_client, chat, "zèbre xylophone", pid)
    assert "sources" not in dict(events)
    assert text_of(events) == "Écho : zèbre xylophone"
    assert "sources" not in (await last_answer(user_client, chat))["metadata"]


async def test_the_switch_is_kept_and_stops_everything(app, user_client, on_demand):
    pid, workspace, _ = on_demand
    for use in ("tool", "auto"):
        await index_with(user_client, workspace, by_provider(pid, use=use))
        chat = await new_chat(user_client, workspace)
        await chat_events(user_client, chat, QUESTION, pid, model="fake-tools", documents=False)
        await chat_events(user_client, chat, QUESTION, pid, model="fake-tools")  # still off
        for request in requests(app)[-2:]:
            assert request["messages"][-1]["content"] == QUESTION
            assert "search_documents" not in json.dumps(request["tools"])
        detail = (await user_client.get(f"/api/conversations/{chat}")).json()
        assert detail["documents_enabled"] is False
    # The workspace says how a new conversation starts.
    await user_client.patch(f"/api/workspaces/{workspace}", json={"switches": {"documents": False}})
    chat = await new_chat(user_client, workspace)
    assert "sources" not in dict(await chat_events(user_client, chat, QUESTION, pid))


async def test_a_short_question_is_understood_with_the_one_before(app, user_client, library):
    pid, workspace, _ = library
    chat = await new_chat(user_client, workspace)
    await chat_events(user_client, chat, QUESTION, pid)
    events = await chat_events(user_client, chat, "Et par quel moyen ?", pid)
    assert dict(events)["sources"]["sources"][0]["name"] == "contrat.txt"
    events = await chat_events(user_client, chat, "Merci !", pid)
    assert "sources" not in dict(events)


async def test_past_answers_lose_their_old_numbers(app, user_client, library):
    pid, workspace, _ = library
    chat = await new_chat(user_client, workspace)
    await chat_events(user_client, chat, QUESTION, pid)  # the echo holds "[1] contrat.txt"
    assert "[1] contrat.txt" in (await last_answer(user_client, chat))["content"]
    await chat_events(user_client, chat, "Quel budget pour Alpaga ?", pid)
    past, question = requests(app)[-1]["messages"][-2:]
    assert "contrat.txt" in past["content"] and "[1] contrat" not in past["content"]
    assert "[1] reunion.txt" in question["content"]


async def test_the_model_searches_by_itself(app, user_client, on_demand):
    pid, workspace, _ = on_demand
    chat = await new_chat(user_client, workspace)
    text = search_call("préavis de résiliation")
    events = await chat_events(user_client, chat, text, pid, model="fake-tools")
    first, second = requests(app)[-2:]
    # No passage goes with the question, only a reminder to search; it is not saved.
    sent = first["messages"][-1]["content"]
    assert sent.startswith(text) and sent.endswith("cherche d'abord avec search_documents.)")
    assert CONTRACT not in sent
    saved = (await user_client.get(f"/api/conversations/{chat}")).json()["messages"]
    assert saved[0]["content"] == text
    assert "search_documents" in [tool["function"]["name"] for tool in first["tools"]]
    assert "- contrat.txt" in first["messages"][0]["content"]  # what there is to search
    assert f"[1] contrat.txt\n{CONTRACT}" in second["messages"][-1]["content"]
    # Runs without asking: it only reads the user's own documents.
    assert "tool_approval_required" not in dict(events)
    assert dict(events)["sources"]["sources"][0]["name"] == "contrat.txt"

    # The next answer goes on counting; an old number it cites is still known.
    await chat_events(user_client, chat, search_call("budget Alpaga"), pid, model="fake-tools")
    sources = (await last_answer(user_client, chat))["metadata"]["sources"]
    named = {s["n"]: s["name"] for s in sources}
    assert "reunion.txt" in named.values()
    assert [n for n, name in named.items() if name == "reunion.txt"][0] > 1
    # The same passage again keeps its number.
    await chat_events(
        user_client, chat, search_call("préavis de résiliation"), pid, model="fake-tools"
    )
    sources = (await last_answer(user_client, chat))["metadata"]["sources"]
    assert (sources[0]["n"], sources[0]["name"]) == (1, "contrat.txt")


async def test_changing_the_way_in_the_middle_of_a_conversation(app, user_client, on_demand):
    """The passages of the "auto" way are not sent again: their numbers must not stay, or the
    model hangs new answers on them (seen with Qwen)."""
    pid, workspace, _ = on_demand
    await index_with(user_client, workspace, by_provider(pid, use="auto"))
    chat = await new_chat(user_client, workspace)
    await chat_events(user_client, chat, QUESTION, pid, model="fake-tools")
    assert "[1] contrat" in (await last_answer(user_client, chat))["content"]
    await index_with(user_client, workspace, by_provider(pid, use="tool"))
    await chat_events(user_client, chat, "Il faut faire [1] comment ?", pid, model="fake-tools")
    request = requests(app)[-1]
    assert "search_documents" in request["messages"][0]["content"]  # told to search first
    assert "[1] contrat" not in request["messages"][-2]["content"]
    assert "sources" not in (await last_answer(user_client, chat))["metadata"]


async def test_a_model_without_tools_gets_the_passages_anyway(app, user_client, on_demand):
    pid, workspace, _ = on_demand
    chat = await new_chat(user_client, workspace)
    events = await chat_events(user_client, chat, QUESTION, pid)  # fake-echo: no tools
    assert dict(events)["sources"]["sources"][0]["name"] == "contrat.txt"


async def test_the_tool_never_leaves_the_workspace(app, user_client, other_user_client, on_demand):
    pid, _, _ = on_demand
    other = (await user_client.post("/api/workspaces", json={"name": "Autre"})).json()["id"]
    await index_with(user_client, other, by_provider(pid, use="tool", min_score=0))
    await read(app, user_client, await send_file(user_client, other, b"Un lama", "lama.txt"))
    theirs, _ = await filled(
        app, other_user_client, pid, {"moi.txt": "Un alpaga"}, use="tool", min_score=0
    )
    for client, workspace, name in (
        (user_client, other, "lama.txt"),
        (other_user_client, theirs, "moi.txt"),
    ):
        chat = await new_chat(client, workspace)
        text = search_call("préavis de résiliation")
        await chat_events(client, chat, text, pid, model="fake-tools")
        sources = (await last_answer(client, chat))["metadata"]["sources"]
        assert {s["name"] for s in sources} == {name}


async def test_a_failure_never_stops_the_answer(app, user_client, library, monkeypatch):
    from llamatch.llm.openai_compat import OpenAICompatClient, ProviderError

    pid, workspace, _ = library
    chat = await new_chat(user_client, workspace)

    async def down(*_):
        raise ProviderError("unreachable", "Le serveur ne répond pas.")

    monkeypatch.setattr(OpenAICompatClient, "embeddings", down)
    events = await chat_events(user_client, chat, QUESTION, pid)
    assert text_of(events) == f"Écho : {QUESTION}"
    assert dict(events)["sources"] == {"sources": [], "error": "Le serveur ne répond pas."}
    answer = await last_answer(user_client, chat)
    assert answer["status"] == "complete"
    assert answer["metadata"]["documents_error"] == "Le serveur ne répond pas."


async def test_regenerating_searches_again(app, user_client, library):
    pid, workspace, _ = library
    chat = await new_chat(user_client, workspace)
    await chat_events(user_client, chat, QUESTION, pid)
    answer = await last_answer(user_client, chat)
    response = await user_client.post(
        f"/api/messages/{answer['id']}/regenerate",
        json={"provider_id": pid, "model": "fake-echo"},
    )
    assert dict(parse_sse(response.text))["sources"]["sources"][0]["name"] == "contrat.txt"
    assert requests(app)[-1]["messages"][-1]["content"].endswith(QUESTION)


async def test_a_small_context_keeps_room_for_the_conversation(
    app, user_client, admin_client, library
):
    pid, workspace, _ = library
    await index_with(user_client, workspace, by_provider(pid, min_score=0))
    chat = await new_chat(user_client, workspace)
    question = "préavis courgettes budget"
    events = await chat_events(user_client, chat, question, pid)
    assert len(dict(events)["sources"]["sources"]) == 3
    changed = await admin_client.put(
        SETTINGS, json={"provider_id": pid, "model_id": "fake-echo", "max_context": 700}
    )
    assert changed.status_code == 200, changed.text
    events = await chat_events(user_client, chat, question, pid)
    assert len(dict(events)["sources"]["sources"]) < 3


async def test_the_markdown_export_lists_the_cited_documents(app, user_client, library):
    pid, workspace, _ = library
    chat = await new_chat(user_client, workspace)
    await chat_events(user_client, chat, QUESTION, pid)
    export = (await user_client.get(f"/api/conversations/{chat}/export?format=md")).text
    assert "**Sources**" in export and "- \\[1\\] contrat.txt" in export


def test_citations():
    text = "Le préavis est de 23 jours [1][3], ou `t[2]` [2, 4].\n```\nx[1]\n```\nFin [9]."
    assert cited_numbers(text) == {1, 2, 3, 4, 9}
    kept = without_citations(text, [{"n": n} for n in (1, 2, 3, 4)])
    assert kept == "Le préavis est de 23 jours, ou `t[2]`.\n```\nx[1]\n```\nFin [9]."


@pytest.mark.parametrize(
    ("question", "expected"),
    [("Et pour le garage ?", True), ("merci !", False), ("mot " * 13 + "?", False)],
)
def test_follow_up(question, expected):
    assert is_follow_up(question) is expected
