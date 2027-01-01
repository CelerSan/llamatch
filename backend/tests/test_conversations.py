"""Step 12: conversations whose messages form a tree, and their API."""

from datetime import timedelta

import pytest
from sqlmodel import Session, func, select

from llamatch.conversations import get_active_path, get_children
from llamatch.models import Conversation, Message, Provider, User, utc_now
from llamatch.workspaces import default_workspace

# --- helpers -------------------------------------------------------------------


def user_id(app, username: str) -> int:
    with Session(app.state.engine) as s:
        return s.exec(select(User.id).where(User.username == username)).one()


def user_public_id(app, username: str) -> str:
    with Session(app.state.engine) as s:
        return s.exec(select(User.public_id).where(User.username == username)).one()


def by_public_id(session: Session, public_id: str) -> Conversation | None:
    """A conversation from the id the API gives (step 33a)."""
    return session.exec(select(Conversation).where(Conversation.public_id == public_id)).first()


class Tree:
    """Builds messages with strictly increasing dates (the order of variants)."""

    def __init__(self, session: Session, conversation: Conversation) -> None:
        self.s = session
        self.conversation = conversation
        self.clock = utc_now()
        self.ids: dict[str, int] = {}

    def add(self, name: str, role: str, parent: str | None = None, **fields) -> int:
        self.clock += timedelta(seconds=1)
        message = Message(
            conversation_id=self.conversation.id,
            parent_id=self.ids[parent] if parent else None,
            role=role,
            content=name,
            created_at=self.clock,
            updated_at=self.clock,
            **fields,
        )
        self.s.add(message)
        self.s.commit()
        self.s.refresh(message)
        self.ids[name] = message.id
        return message.id


def build_branchy_tree(session: Session, conversation: Conversation) -> Tree:
    """
    u1 ─┬─ a1 ── u2 ─┬─ a2
        │            └─ a2b   (regenerated answer)
        └─ a1b ── u3 ── a3    (regenerated first answer, then a new question)
    u1b ── a1c                (edited first question)
    """
    t = Tree(session, conversation)
    t.add("u1", "user")
    t.add("a1", "assistant", "u1")
    t.add("u2", "user", "a1")
    t.add("a2", "assistant", "u2")
    t.add("a2b", "assistant", "u2")
    t.add("a1b", "assistant", "u1")
    t.add("u3", "user", "a1b")
    t.add("a3", "assistant", "u3")
    t.add("u1b", "user")
    t.add("a1c", "assistant", "u1b")
    return t


def new_conversation(session: Session, owner_id: int, title: str = "Test") -> Conversation:
    conversation = Conversation(
        user_id=owner_id, workspace_id=default_workspace(session, owner_id).id, title=title
    )
    session.add(conversation)
    session.commit()
    session.refresh(conversation)
    return conversation


@pytest.fixture
def tree(app, admin_client, db_session) -> Tree:
    conversation = new_conversation(db_session, user_id(app, "admin"))
    return build_branchy_tree(db_session, conversation)


def set_leaf(tree: Tree, name: str | None) -> None:
    tree.conversation.current_leaf_id = tree.ids[name] if name else None
    tree.s.add(tree.conversation)
    tree.s.commit()


def contents(messages) -> list[str]:
    return [m.content if isinstance(m, Message) else m["content"] for m in messages]


# --- tree functions ------------------------------------------------------------


@pytest.mark.parametrize(
    ("leaf", "expected"),
    [
        ("a2", ["u1", "a1", "u2", "a2"]),
        ("a2b", ["u1", "a1", "u2", "a2b"]),
        ("a3", ["u1", "a1b", "u3", "a3"]),
        ("u3", ["u1", "a1b", "u3"]),
        ("a1c", ["u1b", "a1c"]),
        (None, []),
    ],
)
def test_active_path_follows_current_leaf(tree, leaf, expected):
    set_leaf(tree, leaf)
    assert contents(get_active_path(tree.s, tree.conversation)) == expected


def test_active_path_ignores_a_leaf_of_another_conversation(tree, app, db_session):
    other = new_conversation(db_session, user_id(app, "admin"))
    stray = Tree(db_session, other).add("ailleurs", "user")
    tree.conversation.current_leaf_id = stray
    assert get_active_path(tree.s, tree.conversation) == []


def test_get_children_returns_variants_oldest_first(tree):
    by_name = {name: tree.s.get(Message, i) for name, i in tree.ids.items()}
    assert contents(get_children(tree.s, by_name["u1"])) == ["a1", "a1b"]
    assert contents(get_children(tree.s, by_name["u2"])) == ["a2", "a2b"]
    assert contents(get_children(tree.s, by_name["a1b"])) == ["u3"]
    assert get_children(tree.s, by_name["a2"]) == []


# --- API: active path, siblings ------------------------------------------------


def siblings(body) -> list[tuple[str, int, int]]:
    return [(m["content"], m["sibling_position"], m["sibling_count"]) for m in body["messages"]]


async def test_get_returns_active_path_with_sibling_positions(admin_client, tree):
    set_leaf(tree, "a2b")
    body = (await admin_client.get(f"/api/conversations/{tree.conversation.public_id}")).json()
    assert body["current_leaf_id"] == tree.ids["a2b"]
    assert siblings(body) == [("u1", 1, 2), ("a1", 1, 2), ("u2", 1, 1), ("a2b", 2, 2)]

    set_leaf(tree, "a3")
    body = (await admin_client.get(f"/api/conversations/{tree.conversation.public_id}")).json()
    assert siblings(body) == [("u1", 1, 2), ("a1b", 2, 2), ("u3", 1, 1), ("a3", 1, 1)]

    set_leaf(tree, "a1c")
    body = (await admin_client.get(f"/api/conversations/{tree.conversation.public_id}")).json()
    assert siblings(body) == [("u1b", 2, 2), ("a1c", 1, 1)]


async def test_patch_current_leaf_switches_branch(admin_client, tree):
    url = f"/api/conversations/{tree.conversation.public_id}"
    response = await admin_client.patch(url, json={"current_leaf_id": tree.ids["a2"]})
    assert response.status_code == 200
    assert contents(response.json()["messages"]) == ["u1", "a1", "u2", "a2"]
    response = await admin_client.patch(url, json={"current_leaf_id": tree.ids["a3"]})
    assert contents(response.json()["messages"]) == ["u1", "a1b", "u3", "a3"]
    assert contents((await admin_client.get(url)).json()["messages"]) == ["u1", "a1b", "u3", "a3"]


async def test_patch_current_leaf_refuses_foreign_message(app, admin_client, tree, db_session):
    other = new_conversation(db_session, user_id(app, "admin"))
    stray = Tree(db_session, other).add("ailleurs", "user")
    url = f"/api/conversations/{tree.conversation.public_id}"
    for bad in (stray, 999_999):
        response = await admin_client.patch(url, json={"current_leaf_id": bad})
        assert response.status_code == 422
        assert response.json()["detail"] == "Ce message n'appartient pas à cette conversation."


async def test_message_fields_are_returned(app, admin_client, db_session):
    provider = Provider(name="Local", base_url="http://fake-llm/v1")
    db_session.add(provider)
    db_session.commit()
    conversation = new_conversation(db_session, user_id(app, "admin"))
    t = Tree(db_session, conversation)
    t.add("question", "user")
    leaf = t.add(
        "réponse",
        "assistant",
        "question",
        reasoning="je réfléchis",
        provider_id=provider.id,
        model="fake-thinker",
        status="interrupted",
        meta={"duration_ms": 1200, "completion_tokens": 42},
    )
    conversation.current_leaf_id = leaf
    db_session.add(conversation)
    db_session.commit()

    body = (await admin_client.get(f"/api/conversations/{conversation.public_id}")).json()
    answer = body["messages"][1]
    assert answer["role"] == "assistant"
    assert answer["parent_id"] == t.ids["question"]
    assert answer["reasoning"] == "je réfléchis"
    assert answer["provider_id"] == provider.id
    assert answer["model"] == "fake-thinker"
    assert answer["status"] == "interrupted"
    assert answer["metadata"] == {"duration_ms": 1200, "completion_tokens": 42}

    # Deleting the provider keeps the message and its model name.
    db_session.delete(provider)
    db_session.commit()
    body = (await admin_client.get(f"/api/conversations/{conversation.public_id}")).json()
    assert body["messages"][1]["provider_id"] is None
    assert body["messages"][1]["model"] == "fake-thinker"


# --- API: create, list, rename, delete -----------------------------------------


async def test_create_list_rename_delete(user_client):
    created = await user_client.post("/api/conversations", json={"title": "  Recettes  "})
    assert created.status_code == 201
    body = created.json()
    assert body["title"] == "Recettes"
    assert body["messages"] == [] and body["current_leaf_id"] is None

    default = (await user_client.post("/api/conversations", json={})).json()
    assert default["title"] == "Nouvelle conversation"
    blank = (await user_client.post("/api/conversations", json={"title": "  "})).json()
    assert blank["title"] == "Nouvelle conversation"

    listed = (await user_client.get("/api/conversations")).json()
    assert [c["id"] for c in listed] == [blank["id"], default["id"], body["id"]]
    assert set(listed[0]) == {"id", "title", "workspace_id", "pinned", "created_at", "updated_at"}

    url = f"/api/conversations/{body['id']}"
    renamed = await user_client.patch(url, json={"title": "Recettes de crêpes"})
    assert renamed.status_code == 200 and renamed.json()["title"] == "Recettes de crêpes"
    empty = await user_client.patch(url, json={"title": "   "})
    assert empty.status_code == 422
    assert "Le titre est obligatoire" in empty.json()["detail"][0]["msg"]

    assert (await user_client.delete(url)).status_code == 204
    assert (await user_client.get(url)).status_code == 404
    remaining = [c["id"] for c in (await user_client.get("/api/conversations")).json()]
    assert body["id"] not in remaining and len(remaining) == 2


async def test_deleting_a_conversation_deletes_its_messages(admin_client, tree, db_session):
    def count(model, **where):
        query = select(func.count()).select_from(model)
        for field, value in where.items():
            query = query.where(getattr(model, field) == value)
        return db_session.exec(query).one()

    conversation_id = tree.conversation.id
    assert count(Message, conversation_id=conversation_id) == 10
    response = await admin_client.delete(f"/api/conversations/{tree.conversation.public_id}")
    assert response.status_code == 204
    db_session.expire_all()
    assert count(Message, conversation_id=conversation_id) == 0
    assert count(Conversation, id=conversation_id) == 0


async def test_deleting_a_user_deletes_their_conversations(app, admin_client, user_client):
    created = (await user_client.post("/api/conversations", json={"title": "À moi"})).json()
    with Session(app.state.engine) as s:
        conversation = by_public_id(s, created["id"])
        internal = conversation.id
        Tree(s, conversation).add("bonjour", "user")
    alice = user_public_id(app, "alice")
    assert (await admin_client.delete(f"/api/admin/users/{alice}")).status_code == 204
    with Session(app.state.engine) as s:
        assert by_public_id(s, created["id"]) is None
        assert s.exec(select(Message).where(Message.conversation_id == internal)).all() == []


# --- isolation (rule 11) -------------------------------------------------------


async def test_users_never_see_each_others_conversations(admin_client, user_client):
    admins = (await admin_client.post("/api/conversations", json={"title": "Admin"})).json()
    alices = (await user_client.post("/api/conversations", json={"title": "Alice"})).json()

    for intruder, victim in ((user_client, admins), (admin_client, alices)):
        url = f"/api/conversations/{victim['id']}"
        assert victim["id"] not in [
            c["id"] for c in (await intruder.get("/api/conversations")).json()
        ]
        for response in (
            await intruder.get(url),
            await intruder.patch(url, json={"title": "piraté"}),
            await intruder.delete(url),
        ):
            assert response.status_code == 404
            assert response.json()["detail"] == "Conversation introuvable."

    # Nothing was changed nor deleted.
    assert (await admin_client.get(f"/api/conversations/{admins['id']}")).json()["title"] == "Admin"
    assert (await user_client.get(f"/api/conversations/{alices['id']}")).json()["title"] == "Alice"


async def test_cannot_point_own_conversation_at_another_users_message(
    app, user_client, other_user_client, db_session
):
    bobs = new_conversation(db_session, user_id(app, "bob"))
    bobs_message = Tree(db_session, bobs).add("secret de Bob", "user")
    mine = (await user_client.post("/api/conversations", json={})).json()
    response = await user_client.patch(
        f"/api/conversations/{mine['id']}", json={"current_leaf_id": bobs_message}
    )
    assert response.status_code == 422
    body = (await user_client.get(f"/api/conversations/{mine['id']}")).json()
    assert body["messages"] == []
