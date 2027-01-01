"""Step 69: full-text search and pinned conversations."""

import pytest
from sqlalchemy import text
from sqlmodel import select

from llamatch.db import make_engine, run_migrations
from llamatch.models import Conversation, Message
from llamatch.search import excerpt_parts, match_query


async def new_conversation(client, title="Sans rapport", workspace_id=None) -> str:
    body = {"title": title, **({"workspace_id": workspace_id} if workspace_id else {})}
    response = await client.post("/api/conversations", json=body)
    assert response.status_code == 201
    return response.json()["id"]


def add_message(db, public_id: str, content: str, role="user", parent_id=None) -> int:
    conversation = db.exec(select(Conversation).where(Conversation.public_id == public_id)).one()
    message = Message(
        conversation_id=conversation.id, role=role, content=content, parent_id=parent_id
    )
    db.add(message)
    db.commit()
    return message.id


async def find(client, query: str) -> list[dict]:
    response = await client.post("/api/search", json={"query": query})
    assert response.status_code == 200, response.text
    return response.json()


async def ids(client, query: str) -> list[str]:
    return [r["conversation"]["id"] for r in await find(client, query)]


@pytest.mark.parametrize(
    "query", ["reseau", "réseau", "RÉSEAU", "resea", "réseau panne", "panne du reseau", "coeur"]
)
async def test_accents_case_and_beginnings_of_words(user_client, db_session, query):
    c = await new_conversation(user_client)
    message = add_message(db_session, c, "Une panne du Réseau au cœur de la nuit")
    [result] = await find(user_client, query)
    assert result["conversation"]["id"] == c
    assert result["message_id"] == message


async def test_an_accent_typed_finds_the_word_without(user_client, db_session):
    c = await new_conversation(user_client)
    add_message(db_session, c, "le reseau et l'oeuvre")
    assert await ids(user_client, "réseau") == [c]
    assert await ids(user_client, "œuvre") == [c]


async def test_every_word_is_needed(user_client, db_session):
    c = await new_conversation(user_client)
    add_message(db_session, c, "une panne du réseau")
    assert await ids(user_client, "réseau imprimante") == []


async def test_excerpt_is_marked_and_readable(user_client, db_session):
    c = await new_conversation(user_client)
    add_message(db_session, c, "mot " * 200 + "\n## Le **réseau** `local`\n" + "fin " * 200)
    [result] = await find(user_client, "reseau")
    assert [p["text"] for p in result["excerpt"] if p["match"]] == ["réseau"]
    line = "".join(p["text"] for p in result["excerpt"])
    assert "Le réseau local" in " ".join(line.split())
    assert line.startswith("…") and line.endswith("…") and len(line) < 300
    assert not set("*`#\n\x02\x03") & set(line)


def test_excerpt_parts():
    parts = excerpt_parts("[[visual:x]] un \x02réseau\x03, **\x02réseaux\x03**")
    assert [(p.text, p.match) for p in parts] == [
        ("un ", False),
        ("réseau", True),
        (", ", False),
        ("réseaux", True),
    ]


@pytest.mark.parametrize(
    ("marked", "shown"),
    [
        ('…th" x="1"><text>\x02Eau\x03</text></g> <line class="a…', "… Eau …"),
        ("si a < b et b > c, \x02eau\x03", "si a < b et b > c, eau"),
        ("List<\x02String\x03>", "List<String>"),
    ],
)
def test_tags_are_left_out_of_excerpts(marked, shown):
    assert "".join(p.text for p in excerpt_parts(marked)) == shown


async def test_title_first_then_most_recent(user_client, db_session):
    by_title = await new_conversation(user_client, "Mon réseau")
    old = await new_conversation(user_client)
    recent = await new_conversation(user_client)
    for c in (old, recent):
        add_message(db_session, c, "réseau")
    results = await find(user_client, "reseau")
    assert [r["conversation"]["id"] for r in results] == [by_title, recent, old]
    assert results[0]["message_id"] is None and results[0]["excerpt"] == []


async def test_one_result_for_each_conversation(user_client, db_session):
    c = await new_conversation(user_client)
    add_message(db_session, c, "longue phrase qui parle un peu de réseau " + "et du reste " * 50)
    best = add_message(db_session, c, "réseau réseau", "assistant")
    [result] = await find(user_client, "réseau")
    assert result["message_id"] == best


async def test_index_follows_messages(user_client, db_session):
    c = await new_conversation(user_client)
    first = add_message(db_session, c, "avant")
    add_message(db_session, c, "enfant", "assistant", parent_id=first)
    assert await ids(user_client, "avant") == [c]

    message = db_session.get(Message, first)
    message.content = "après"
    db_session.add(message)
    db_session.commit()
    assert await ids(user_client, "avant") == []
    assert await ids(user_client, "apres") == [c]

    db_session.delete(message)  # its answer goes with it (ON DELETE CASCADE)
    db_session.commit()
    assert await ids(user_client, "apres") == []
    assert await ids(user_client, "enfant") == []
    check_index(db_session)


async def test_index_follows_titles_and_deleted_conversations(user_client, db_session):
    c = await new_conversation(user_client, "Jardin")
    message = add_message(db_session, c, "tomates")
    add_message(db_session, c, "courgettes", "assistant", parent_id=message)
    await user_client.patch(f"/api/conversations/{c}", json={"title": "Potager"})
    assert await ids(user_client, "jardin") == []
    assert await ids(user_client, "potager") == [c]
    assert (await user_client.delete(f"/api/conversations/{c}")).status_code == 204
    for word in ("potager", "tomates", "courgettes"):
        assert await ids(user_client, word) == []
        for index in ("messages_fts", "conversations_fts"):
            found = db_session.execute(
                text(f"SELECT count(*) FROM {index} WHERE {index} MATCH '{word}'")
            )
            assert found.scalar() == 0
    check_index(db_session)


def check_index(db) -> None:
    """SQLite itself compares each index with its table (an error when they differ)."""
    for index in ("messages_fts", "conversations_fts"):
        db.execute(text(f"INSERT INTO {index}({index}, rank) VALUES ('integrity-check', 1)"))
    db.rollback()


async def test_another_user_finds_nothing(user_client, other_user_client, admin_client, db_session):
    c = await new_conversation(user_client, "Secret titre")
    add_message(db_session, c, "secret message")
    assert await ids(user_client, "secret") == [c]
    assert await find(other_user_client, "secret") == []
    assert await find(admin_client, "secret") == []


async def test_login_needed(client):
    assert (await client.post("/api/search", json={"query": "a"})).status_code == 401


async def test_every_workspace(user_client, db_session):
    other = (await user_client.post("/api/workspaces", json={"name": "Autre"})).json()["id"]
    c = await new_conversation(user_client, workspace_id=other)
    add_message(db_session, c, "réseau")
    [result] = await find(user_client, "réseau")
    assert result["conversation"]["workspace_id"] == other


@pytest.mark.parametrize(
    "query",
    [
        "",
        "   ",
        "+++",
        '"',
        "*",
        "NEAR(",
        'a" OR "b',
        "content:x",
        "-x",
        "^a",
        "\x00",
        "a\x00b",
        "'",
    ],
)
async def test_signs_are_never_operators(user_client, query):
    assert await find(user_client, query) == []


async def test_system_messages_are_left_out(user_client, db_session):
    c = await new_conversation(user_client)
    add_message(db_session, c, "consigne", "system")
    assert await ids(user_client, "consigne") == []


def test_match_query():
    assert match_query('réseau wi"fi') == '("réseau"*) AND ("wi""fi"*)'
    assert match_query("…") is None


def test_existing_messages_are_indexed(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path}/old.db")
    run_migrations(engine, "0040")
    with engine.begin() as c:
        c.execute(text("PRAGMA foreign_keys=OFF"))
        c.execute(
            text(
                "INSERT INTO conversations (id, user_id, workspace_id, title, created_at,"
                " updated_at) VALUES (1, 1, 1, 'Vieux réseau', '2026-01-01', '2026-01-01')"
            )
        )
        c.execute(
            text(
                "INSERT INTO messages (id, conversation_id, role, content, status, meta,"
                " created_at, updated_at) VALUES (7, 1, 'user', 'Ma première panne', 'complete',"
                " '{}', '2026-01-01', '2026-01-01')"
            )
        )
    run_migrations(engine)
    with engine.connect() as c:
        for index, word, row in (("messages", "premiere", 7), ("conversations", "reseau", 1)):
            sql = f"SELECT rowid FROM {index}_fts WHERE {index}_fts MATCH '{word}'"
            assert c.execute(text(sql)).scalars().all() == [row]
        assert c.execute(text("SELECT pinned FROM conversations")).scalar() == 0


def test_triggers_are_there_after_every_migration(app, db_session):
    """A migration that rebuilds `messages` or `conversations` drops them silently."""
    names = db_session.execute(
        text("SELECT name FROM sqlite_master WHERE type = 'trigger'")
    ).scalars()
    assert {
        f"{table}_fts_{event}"
        for table in ("messages", "conversations")
        for event in ("insert", "delete", "update")
    } <= set(names)


# --- pins ------------------------------------------------------------------------


async def test_pin_and_unpin(user_client, other_user_client):
    c = await new_conversation(user_client)
    before = (await user_client.get(f"/api/conversations/{c}")).json()
    assert before["pinned"] is False
    saved = await user_client.patch(f"/api/conversations/{c}", json={"pinned": True})
    assert saved.json()["pinned"] is True
    assert saved.json()["updated_at"] == before["updated_at"]
    [listed] = (await user_client.get("/api/conversations")).json()
    assert listed["pinned"] is True
    # Renaming changes nothing else.
    await user_client.patch(f"/api/conversations/{c}", json={"title": "Autre"})
    assert (await user_client.get(f"/api/conversations/{c}")).json()["pinned"] is True

    refused = await other_user_client.patch(f"/api/conversations/{c}", json={"pinned": False})
    assert refused.status_code == 404
    saved = await user_client.patch(f"/api/conversations/{c}", json={"pinned": False})
    assert saved.json()["pinned"] is False
