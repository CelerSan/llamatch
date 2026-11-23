"""Step 23: regenerating an answer creates a sibling; switching variants follows the latest
branch below the chosen one."""

from sqlmodel import Session

from llamatch.models import ModelAccess
from tests.test_chat import add_provider, parse_sse
from tests.test_conversations import by_public_id


async def send(client, conversation_id, content, provider_id, model="fake-echo"):
    response = await client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": content, "provider_id": provider_id, "model": model},
    )
    assert response.status_code == 200, response.text
    return parse_sse(response.text)


async def regenerate(client, message_id, provider_id, model="fake-echo"):
    return await client.post(
        f"/api/messages/{message_id}/regenerate",
        json={"provider_id": provider_id, "model": model},
    )


async def path(client, conversation_id):
    return (await client.get(f"/api/conversations/{conversation_id}")).json()["messages"]


def answer_id(events) -> int:
    return next(d["id"] for n, d in events if n == "assistant_start")


async def test_regenerating_twice_gives_three_siblings(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    first = answer_id(await send(user_client, conversation, "Donne-moi un prénom", pid))

    second_response = await regenerate(user_client, first, pid, "fake-thinker")
    assert second_response.status_code == 200
    second = parse_sse(second_response.text)
    assert [n for n, _ in second][:2] == ["user_message", "assistant_start"]
    third = answer_id(parse_sse((await regenerate(user_client, first, pid)).text))

    messages = await path(user_client, conversation)
    assert [m["role"] for m in messages] == ["user", "assistant"]
    question, latest = messages
    assert latest["id"] == third  # the active path follows the newest variant
    assert (latest["sibling_position"], latest["sibling_count"]) == (3, 3)
    assert latest["sibling_ids"] == [first, answer_id(second), third]
    assert latest["parent_id"] == question["id"]
    assert question["sibling_ids"] == [question["id"]]
    # Nothing was lost: the first variant is still there.
    assert len(latest["sibling_ids"]) == 3
    with Session(app.state.engine) as s:
        conv = by_public_id(s, conversation)
        assert conv.current_leaf_id == third
        assert conv.last_model == "fake-echo"


async def test_regenerated_answer_only_sees_the_history_up_to_its_question(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    first = answer_id(await send(user_client, conversation, "#historique", pid))
    events = parse_sse((await regenerate(user_client, first, pid)).text)
    text = "".join(d["text"] for n, d in events if n == "content_delta")
    assert text.startswith("Messages reçus : 1.")  # the question only, not the old answer
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert sent == [{"role": "user", "content": "#historique"}]


async def test_switching_variant_follows_its_latest_branch(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    first = answer_id(await send(user_client, conversation, "question", pid))
    await send(user_client, conversation, "suite de la variante 1", pid)
    second = answer_id(parse_sse((await regenerate(user_client, first, pid)).text))

    messages = await path(user_client, conversation)
    assert [m["content"] for m in messages] == ["question", "Écho : question"]
    assert messages[1]["id"] == second

    # Back to variant 1: its follow-up comes back too.
    response = await user_client.patch(
        f"/api/conversations/{conversation}", json={"current_leaf_id": first}
    )
    assert response.status_code == 200
    contents = [m["content"] for m in response.json()["messages"]]
    assert contents == [
        "question",
        "Écho : question",
        "suite de la variante 1",
        "Écho : suite de la variante 1",
    ]
    assert response.json()["messages"][1]["sibling_position"] == 1
    # And the choice is kept (reloading the page shows the same branch).
    assert [m["content"] for m in await path(user_client, conversation)] == contents

    # Forward again to variant 2: no follow-up there.
    response = await user_client.patch(
        f"/api/conversations/{conversation}", json={"current_leaf_id": second}
    )
    assert [m["id"] for m in response.json()["messages"]][-1] == second


async def test_only_an_answer_can_be_regenerated(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    events = await send(user_client, conversation, "question", pid)
    question = events[0][1]["id"]
    response = await regenerate(user_client, question, pid)
    assert response.status_code == 422
    assert response.json()["detail"] == "Seule une réponse peut être régénérée."


async def test_isolation_and_access(app, user_client, other_user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    first = answer_id(await send(user_client, conversation, "à moi", pid))

    stolen = await regenerate(other_user_client, first, pid)
    assert stolen.status_code == 404
    assert stolen.json()["detail"] == "Message introuvable."
    assert (await regenerate(user_client, 999_999, pid)).status_code == 404

    with Session(app.state.engine) as s:
        s.add(ModelAccess(provider_id=pid, model_id="fake-thinker", visibility="admins"))
        s.commit()
    refused = await regenerate(user_client, first, pid, "fake-thinker")
    assert refused.status_code == 403
    assert len((await path(user_client, conversation))[1]["sibling_ids"]) == 1  # nothing created
