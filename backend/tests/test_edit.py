"""Step 24: editing a sent message creates a sibling branch; the old branch stays whole."""

from tests.test_chat import add_provider, parse_sse


async def send(client, conversation_id, content, provider_id, **extra):
    response = await client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": content, "provider_id": provider_id, "model": "fake-echo", **extra},
    )
    assert response.status_code == 200, response.text
    return parse_sse(response.text)


async def contents(client, conversation_id):
    body = (await client.get(f"/api/conversations/{conversation_id}")).json()
    return [m["content"] for m in body["messages"]], body["messages"]


async def test_editing_the_second_message_makes_a_new_branch(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    await send(user_client, conversation, "un", pid)
    deux = await send(user_client, conversation, "deux", pid)
    await send(user_client, conversation, "trois", pid)
    original = deux[0][1]  # user_message event: id and parent_id of "deux"

    # Edit "deux": a new user message under the same parent (the answer to "un").
    edited = await send(user_client, conversation, "DEUX", pid, parent_id=original["parent_id"])
    assert edited[0][1]["parent_id"] == original["parent_id"]

    texts, messages = await contents(user_client, conversation)
    assert texts == ["un", "Écho : un", "DEUX", "Écho : DEUX"]  # "trois" is not on this branch
    assert messages[2]["sibling_ids"] == [original["id"], edited[0][1]["id"]]
    assert (messages[2]["sibling_position"], messages[2]["sibling_count"]) == (2, 2)

    # Back to "deux": the old branch is whole, with "trois".
    response = await user_client.patch(
        f"/api/conversations/{conversation}", json={"current_leaf_id": original["id"]}
    )
    assert [m["content"] for m in response.json()["messages"]] == [
        "un",
        "Écho : un",
        "deux",
        "Écho : deux",
        "trois",
        "Écho : trois",
    ]
    assert response.json()["messages"][2]["sibling_position"] == 1


async def test_the_edited_question_is_answered_with_the_history_before_it(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    await send(user_client, conversation, "un", pid)
    deux = await send(user_client, conversation, "deux", pid)
    await send(user_client, conversation, "#historique", pid, parent_id=deux[0][1]["parent_id"])
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert [m["content"] for m in sent] == ["un", "Écho : un", "#historique"]


async def test_editing_the_first_message(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    first = await send(user_client, conversation, "bonjour", pid)
    await send(user_client, conversation, "Bonjour !", pid, parent_id=None)
    texts, messages = await contents(user_client, conversation)
    assert texts == ["Bonjour !", "Écho : Bonjour !"]
    assert messages[0]["sibling_ids"][0] == first[0][1]["id"]
    assert messages[0]["sibling_position"] == 2
