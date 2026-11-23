"""Step 26: automatic conversation titles."""

import pytest
from sqlmodel import Session

from llamatch import titles
from llamatch.titles import clean_title, fallback_title
from tests.test_chat import add_provider, parse_sse
from tests.test_conversations import by_public_id


async def send(client, conversation_id, content, provider_id, model="fake-echo"):
    response = await client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": content, "provider_id": provider_id, "model": model},
    )
    assert response.status_code == 200, response.text
    return parse_sse(response.text)


async def new_conversation(client, **body) -> str:
    return (await client.post("/api/conversations", json=body)).json()["id"]


def title_of(app, conversation_id) -> tuple[str, bool]:
    with Session(app.state.engine) as s:
        c = by_public_id(s, conversation_id)
        return c.title, c.title_is_auto


async def test_title_is_written_by_the_model_after_the_first_answer(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(
        user_client, title="Comment trier une liste", auto_title=True
    )
    events = await send(user_client, conversation, "Comment trier une liste en Python ?", pid)
    names = [n for n, _ in events]
    assert names[-2:] == ["assistant_end", "conversation_title"]
    assert events[-1][1] == {"id": conversation, "title": "Comment trier une"}
    assert title_of(app, conversation) == ("Comment trier une", False)

    # The title request went to the same model, apart from the conversation itself.
    request = app.state.model_catalog.transport.chat_requests[-1]
    assert request["model"] == "fake-echo"
    assert request["messages"][0]["content"].startswith(titles.TITLE_INSTRUCTION)
    assert "Écho : Comment trier une liste" in request["messages"][0]["content"]

    # Only once: the next answers do not change it.
    later = await send(user_client, conversation, "Et en ordre inverse ?", pid)
    assert "conversation_title" not in [n for n, _ in later]
    listed = (await user_client.get("/api/conversations")).json()
    assert listed[0]["title"] == "Comment trier une"


async def test_without_a_title_the_conversation_gets_one_too(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    await send(user_client, conversation, "Recette de crêpes bretonnes", pid, "fake-thinker")
    assert title_of(app, conversation)[0] == "Recette de crêpes"


async def test_falls_back_to_the_first_words_when_the_model_fails(app, user_client, monkeypatch):
    pid = add_provider(app)
    # The title request fails (the fake LLM answers #erreur500 with an error).
    monkeypatch.setattr(titles, "TITLE_INSTRUCTION", "#erreur500 " + titles.TITLE_INSTRUCTION)
    conversation = await new_conversation(user_client, title="x", auto_title=True)
    events = await send(
        user_client, conversation, "Quels sont les meilleurs fromages de Normandie ?", pid
    )
    assert events[-1][1]["title"] == "Quels sont les meilleurs fromages de"
    assert title_of(app, conversation) == ("Quels sont les meilleurs fromages de", False)


async def test_no_title_when_the_user_chose_one(app, user_client):
    pid = add_provider(app)
    explicit = await new_conversation(user_client, title="Mon titre")
    events = await send(user_client, explicit, "bonjour", pid)
    assert "conversation_title" not in [n for n, _ in events]
    assert title_of(app, explicit) == ("Mon titre", False)

    renamed = await new_conversation(user_client, title="provisoire", auto_title=True)
    await user_client.patch(f"/api/conversations/{renamed}", json={"title": "Tri Python"})
    events = await send(user_client, renamed, "bonjour", pid)
    assert "conversation_title" not in [n for n, _ in events]
    assert title_of(app, renamed) == ("Tri Python", False)


async def test_no_title_after_a_failed_answer(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client, title="#erreur500", auto_title=True)
    events = await send(user_client, conversation, "#erreur500", pid)
    assert "conversation_title" not in [n for n, _ in events]
    assert title_of(app, conversation) == ("#erreur500", True)  # may still get one later


@pytest.mark.parametrize(
    ("raw", "title"),
    [
        ("« Titre : Tri en Python. »", "Tri en Python"),
        ('"Recette des crêpes"', "Recette des crêpes"),
        ("**Voyage au Japon**\nUne suite", "Voyage au Japon"),
        ("<think>je pense</think>\n\nTitle: Python sorting!", "Python sorting"),
        (
            "Un titre beaucoup trop long avec plein de mots en trop ici",
            "Un titre beaucoup trop long avec plein de",
        ),
        ("  \n …  ", None),
        ("<think>pas fini", None),
    ],
)
def test_clean_title(raw, title):
    assert clean_title(raw) == title


def test_fallback_title():
    assert fallback_title("  Bonjour,   comment\nça va ?  ") == "Bonjour, comment ça va ?"
    assert fallback_title("x" * 100).endswith("…")
    assert len(fallback_title("x" * 100)) == 60
    assert fallback_title("   ") == "Nouvelle conversation"
