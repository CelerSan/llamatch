"""Step 25: the whole tree of a conversation, and duplicating a branch."""

from sqlmodel import Session, func, select

from llamatch.conversations import excerpt
from llamatch.models import Conversation, Message
from tests.test_chat import add_provider
from tests.test_conversations import Tree, build_branchy_tree, new_conversation, user_id


def shape(nodes) -> list:
    """(excerpt, children…) — compact view of the tree for comparisons."""
    return [[n["excerpt"], *shape(n["children"])] if n["children"] else n["excerpt"] for n in nodes]


async def test_tree_structure_with_several_branches(app, admin_client, db_session):
    conversation = new_conversation(db_session, user_id(app, "admin"))
    tree = build_branchy_tree(db_session, conversation)
    conversation.current_leaf_id = tree.ids["a2b"]
    db_session.add(conversation)
    db_session.commit()

    body = (await admin_client.get(f"/api/conversations/{conversation.public_id}/tree")).json()
    assert body["current_leaf_id"] == tree.ids["a2b"]
    #   u1 ─┬─ a1 ── u2 ─┬─ a2
    #       │            └─ a2b
    #       └─ a1b ── u3 ── a3
    #   u1b ── a1c
    assert shape(body["roots"]) == [
        ["u1", ["a1", ["u2", "a2", "a2b"]], ["a1b", ["u3", "a3"]]],
        ["u1b", "a1c"],
    ]
    first = body["roots"][0]
    assert (first["id"], first["role"], first["status"]) == (tree.ids["u1"], "user", "complete")
    assert set(first) == {"id", "role", "excerpt", "model", "status", "tool_calls", "children"}


async def test_excerpts_are_one_line_and_60_characters(app, user_client):
    pid = add_provider(app)
    conversation = (await user_client.post("/api/conversations", json={})).json()["id"]
    long_text = "Une première ligne\navec   des espaces " + "x" * 80
    await user_client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": long_text, "provider_id": pid, "model": "fake-echo"},
    )
    body = (await user_client.get(f"/api/conversations/{conversation}/tree")).json()
    question = body["roots"][0]
    assert len(question["excerpt"]) == 60
    assert question["excerpt"].endswith("…")
    assert "\n" not in question["excerpt"]
    answer = question["children"][0]
    assert (answer["role"], answer["model"]) == ("assistant", "fake-echo")
    assert excerpt("court") == "court"


async def test_duplicating_copies_exactly_the_path(app, admin_client, db_session):
    conversation = new_conversation(db_session, user_id(app, "admin"), title="Énigmes")
    tree = build_branchy_tree(db_session, conversation)
    conversation.current_leaf_id = tree.ids["a2"]
    conversation.last_model = "fake-echo"
    db_session.add(conversation)
    db_session.commit()
    before = db_session.exec(
        select(func.count()).select_from(Message).where(Message.conversation_id == conversation.id)
    ).one()

    response = await admin_client.post(
        f"/api/conversations/{conversation.public_id}/duplicate",
        json={"message_id": tree.ids["u3"]},
    )
    assert response.status_code == 201
    copy = response.json()
    assert copy["id"] != conversation.public_id
    assert copy["title"] == "Énigmes (copie)"
    assert [m["content"] for m in copy["messages"]] == ["u1", "a1b", "u3"]
    assert [m["role"] for m in copy["messages"]] == ["user", "assistant", "user"]
    assert all(m["sibling_count"] == 1 for m in copy["messages"])  # a single branch
    assert copy["current_leaf_id"] == copy["messages"][-1]["id"]
    assert copy["last_model"] == "fake-echo"

    # The original conversation is not changed.
    db_session.expire_all()
    original = db_session.get(Conversation, conversation.id)
    assert original.current_leaf_id == tree.ids["a2"]
    after = db_session.exec(
        select(func.count()).select_from(Message).where(Message.conversation_id == conversation.id)
    ).one()
    assert after == before == 10
    # The copy is a new conversation of the same user, listed first.
    listed = (await admin_client.get("/api/conversations")).json()
    assert listed[0]["id"] == copy["id"]


async def test_duplicate_keeps_reasoning_and_metadata(app, admin_client, db_session):
    conversation = new_conversation(db_session, user_id(app, "admin"))
    t = Tree(db_session, conversation)
    t.add("question", "user")
    t.add(
        "réponse",
        "assistant",
        "question",
        reasoning="je pense",
        model="fake-thinker",
        status="streaming",
        meta={"completion_tokens": 7},
    )
    copy = (
        await admin_client.post(
            f"/api/conversations/{conversation.public_id}/duplicate",
            json={"message_id": t.ids["réponse"]},
        )
    ).json()
    answer = copy["messages"][1]
    assert (answer["reasoning"], answer["model"]) == ("je pense", "fake-thinker")
    assert answer["metadata"] == {"completion_tokens": 7}
    assert answer["status"] == "interrupted"  # it was still being written


async def test_tree_and_duplicate_are_private(app, user_client, other_user_client, db_session):
    alices = new_conversation(db_session, user_id(app, "alice"))
    message = Tree(db_session, alices).add("secret", "user")
    url = f"/api/conversations/{alices.public_id}"
    assert (await other_user_client.get(f"{url}/tree")).status_code == 404
    stolen = await other_user_client.post(f"{url}/duplicate", json={"message_id": message})
    assert stolen.status_code == 404

    bobs = (await other_user_client.post("/api/conversations", json={})).json()["id"]
    foreign = await other_user_client.post(
        f"/api/conversations/{bobs}/duplicate", json={"message_id": message}
    )
    assert foreign.status_code == 422
    with Session(app.state.engine) as s:
        assert s.exec(select(func.count()).select_from(Conversation)).one() == 2
