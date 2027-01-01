"""Migrations must never lose data (incident of step 20: rebuilding the `conversations`
table during migration 0008 deleted every message through ON DELETE CASCADE)."""

import sqlite3

import pytest
from sqlalchemy import text

from llamatch.config import get_settings
from llamatch.db import make_engine, run_migrations


@pytest.fixture
def engine(data_dir):
    data_dir.mkdir(parents=True)
    eng = make_engine(get_settings().database_url)
    yield eng
    eng.dispose()


def fill_at_0007(engine) -> None:
    """A user with a session, a provider, a conversation and two messages (schema 0007)."""
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO users (id, username, username_key, display_name, password_hash,"
                " role, is_active, must_change_password, created_at)"
                " VALUES (1, 'ada', 'ada', 'Ada', 'x', 'user', 1, 0, '2026-11-19 10:00:00')"
            )
        )
        c.execute(
            text(
                "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at,"
                " last_seen_at) VALUES (1, 1, 'h', '2026-11-19', '2026-12-19', '2026-11-19')"
            )
        )
        c.execute(
            text(
                "INSERT INTO providers (id, name, type, base_url, enabled, created_at, updated_at)"
                " VALUES (1, 'Faux', 'openai_compatible', 'http://x/v1', 1, '2026-11-19',"
                " '2026-11-19')"
            )
        )
        c.execute(
            text(
                "INSERT INTO conversations (id, user_id, title, current_leaf_id, created_at,"
                " updated_at) VALUES (1, 1, 'Essai', 2, '2026-11-19', '2026-11-19')"
            )
        )
        for mid, parent, role, content in ((1, None, "user", "salut"), (2, 1, "assistant", "Écho")):
            c.execute(
                text(
                    "INSERT INTO messages (id, conversation_id, parent_id, role, content,"
                    " provider_id, status, meta, created_at, updated_at) VALUES"
                    " (:id, 1, :parent, :role, :content, 1, 'complete', '{}', '2026-11-19',"
                    " '2026-11-19')"
                ),
                {"id": mid, "parent": parent, "role": role, "content": content},
            )


def counts(engine) -> dict[str, int]:
    tables = ("users", "sessions", "providers", "conversations", "messages")
    with engine.connect() as c:
        return {t: c.execute(text(f"SELECT count(*) FROM {t}")).scalar() for t in tables}


def test_upgrading_keeps_every_row(engine):
    run_migrations(engine, "0007")
    fill_at_0007(engine)
    before = counts(engine)
    assert before["messages"] == 2

    run_migrations(engine)

    assert counts(engine) == before
    with engine.connect() as c:
        assert c.execute(text("SELECT content FROM messages ORDER BY id")).scalars().all() == [
            "salut",
            "Écho",
        ]


def test_foreign_keys_are_on_again_after_migrating(engine):
    run_migrations(engine)
    for _ in range(3):  # every pooled connection
        with engine.connect() as c:
            assert c.execute(text("PRAGMA foreign_keys")).scalar() == 1


def test_a_backup_is_made_before_migrating_an_existing_database(engine, data_dir):
    run_migrations(engine, "0007")
    fill_at_0007(engine)
    run_migrations(engine)

    backups = sorted((data_dir / "backups").glob("llamatch-*.db"))
    assert len(backups) == 1
    assert "0007" in backups[0].name
    with sqlite3.connect(backups[0]) as saved:
        assert saved.execute("SELECT count(*) FROM messages").fetchone() == (2,)
        assert saved.execute("SELECT version_num FROM alembic_version").fetchone() == ("0007",)


def test_no_backup_for_a_new_or_up_to_date_database(engine, data_dir):
    run_migrations(engine)  # new database
    run_migrations(engine)  # already up to date
    assert not (data_dir / "backups").exists()


def test_only_the_last_backups_are_kept(engine, data_dir):
    from llamatch.db import KEEP_BACKUPS, backup_database

    run_migrations(engine)
    for i in range(KEEP_BACKUPS + 3):
        backup_database(engine, f"test{i:02d}")
    assert len(list((data_dir / "backups").glob("llamatch-*.db"))) == KEEP_BACKUPS


def test_0015_keeps_attachments_and_allows_long_types(engine):
    """0015 rebuilds `attachments` (longer mime_type, for Word and PowerPoint files)."""
    run_migrations(engine, "0014")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO attachments (id, user_id, message_id, filename, mime_type, size,"
                " storage_name, created_at) VALUES (1, 1, 1, 'photo.png', 'image/png', 12,"
                " 'abc.png', '2026-11-20')"
            )
        )
    run_migrations(engine)
    word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    with engine.begin() as c:
        rows = c.execute(text("SELECT id, message_id, filename FROM attachments")).all()
        assert rows == [(1, 1, "photo.png")]
        c.execute(text("UPDATE attachments SET mime_type = :m WHERE id = 1"), {"m": word})
        sql = c.execute(text("SELECT sql FROM sqlite_master WHERE name = 'attachments'")).scalar()
        indexes = c.execute(
            text("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'attachments'")
        ).scalars()
    assert "mime_type VARCHAR(100)" in sql
    assert sorted(indexes) == ["ix_attachments_message_id", "ix_attachments_user_id"]
    assert counts(engine)["messages"] == 2


def test_0016_keeps_model_settings(engine):
    """0016 adds model_settings.transcription (null: the machine-wide choice)."""
    run_migrations(engine, "0015")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO model_settings (id, provider_id, model_id, max_context, updated_at)"
                " VALUES (1, 1, 'qwen', 65536, '2026-11-20')"
            )
        )
    run_migrations(engine)
    with engine.connect() as c:
        rows = c.execute(
            text("SELECT model_id, max_context, transcription FROM model_settings")
        ).all()
    assert rows == [("qwen", 65536, None)]


def test_0017_keeps_model_settings(engine):
    """0017 adds model_settings.media_history (null: the machine-wide choice)."""
    run_migrations(engine, "0016")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO model_settings (id, provider_id, model_id, transcription, updated_at)"
                " VALUES (1, 1, 'qwen', 'api', '2026-11-20')"
            )
        )
    run_migrations(engine)
    with engine.connect() as c:
        rows = c.execute(
            text("SELECT model_id, transcription, media_history FROM model_settings")
        ).all()
    assert rows == [("qwen", "api", None)]


def test_0018_keeps_model_settings(engine):
    """0018 adds model_settings.thinking_budget (Anthropic, Google; null: none)."""
    run_migrations(engine, "0017")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO model_settings (id, provider_id, model_id, media_history, updated_at)"
                " VALUES (1, 1, 'claude', 'all', '2026-11-20')"
            )
        )
    run_migrations(engine)
    with engine.connect() as c:
        rows = c.execute(
            text("SELECT model_id, media_history, thinking_budget FROM model_settings")
        ).all()
    assert rows == [("claude", "all", None)]


def test_0025_removes_custom_tools_and_keeps_the_rest(engine, data_dir):
    """0025 drops the custom tools of step 32d (replaced by MCP servers) and forgets their
    perso_ names in the settings; every other tool name, conversation and message stays."""
    run_migrations(engine, "0024")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO custom_tools (id, name, description, parameters, url_template,"
                " owner_id, created_at, updated_at) VALUES (1, 'perso_meteo', 'Météo', '{}',"
                " 'https://example.org/{ville}', 1, '2026-11-21', '2026-11-21')"
            )
        )
        c.execute(
            text(
                "INSERT INTO app_settings (key, value, updated_at) VALUES"
                " ('custom_tool_allowed_hosts', '[\"localhost:9999\"]', '2026-11-21'),"
                ' (\'tool_modes\', \'{"perso_meteo": "auto", "calculator": "auto"}\','
                " '2026-11-21')"
            )
        )
        c.execute(
            text(
                "INSERT INTO model_settings (id, provider_id, model_id, excluded_tools, updated_at)"
                " VALUES (1, 1, 'qwen', '[\"calculator\", \"perso_meteo\"]', '2026-11-21'),"
                " (2, 1, 'autre', '[\"perso_meteo\"]', '2026-11-21')"
            )
        )
        c.execute(
            text(
                'UPDATE conversations SET allowed_tools = \'["perso_meteo", "mcp_test_add"]\''
                " WHERE id = 1"
            )
        )
    before = counts(engine)

    run_migrations(engine)

    assert counts(engine) == before
    with engine.connect() as c:
        tables = c.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'")).scalars()
        assert "custom_tools" not in set(tables)
        settings = dict(c.execute(text("SELECT key, value FROM app_settings")).all())
        assert "custom_tool_allowed_hosts" not in settings
        assert settings["tool_modes"] == '{"calculator": "auto"}'
        excluded = c.execute(
            text("SELECT id, excluded_tools FROM model_settings ORDER BY id")
        ).all()
        assert excluded == [(1, '["calculator"]'), (2, None)]
        allowed = c.execute(text("SELECT allowed_tools FROM conversations")).scalar()
        assert allowed == '["mcp_test_add"]'
    # The removed definitions remain in the automatic backup.
    backups = sorted((data_dir / "backups").glob("llamatch-0024-*.db"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as saved:
        assert saved.execute("SELECT name FROM custom_tools").fetchall() == [("perso_meteo",)]


def test_0026_adds_the_artifact_tables_and_keeps_the_rest(engine):
    """0026 only creates artifacts and artifact_versions (step 33)."""
    run_migrations(engine, "0025")
    fill_at_0007(engine)
    before = counts(engine)
    run_migrations(engine)
    assert counts(engine) == before
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO artifacts (id, user_id, conversation_id, type, title, created_at,"
                " updated_at) VALUES ('art_000001', 1, 1, 'html', 'Page', '2026-11-22',"
                " '2026-11-22')"
            )
        )
        c.execute(
            text(
                "INSERT INTO artifact_versions (artifact_id, number, content, author, message_id,"
                " created_at) VALUES ('art_000001', 1, '<p/>', 'llm', 2, '2026-11-22')"
            )
        )
        c.execute(text("DELETE FROM messages WHERE id = 2"))  # the answer goes: SET NULL
        assert c.execute(text("SELECT message_id FROM artifact_versions")).scalar() is None
        c.execute(text("DELETE FROM conversations WHERE id = 1"))  # cascades
        assert c.execute(text("SELECT count(*) FROM artifact_versions")).scalar() == 0


def test_0027_gives_a_public_id_to_every_conversation_and_account(engine):
    """0027 (step 33a) adds public ids without rebuilding the tables."""
    run_migrations(engine, "0026")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO conversations (id, user_id, title, created_at, updated_at)"
                " VALUES (2, 1, 'Autre', '2026-11-22', '2026-11-22')"
            )
        )
    before = counts(engine)
    run_migrations(engine)
    assert counts(engine) == before
    with engine.connect() as c:
        for table in ("conversations", "users"):
            ids = c.execute(text(f"SELECT public_id FROM {table}")).scalars().all()
            assert len(ids) == len(set(ids)) == before[table]
            assert all(len(p) == 12 and p.isalnum() for p in ids)
        with pytest.raises(Exception, match="UNIQUE"):
            c.execute(text("UPDATE conversations SET public_id = 'dejapris1234'"))


def test_0029_adds_the_artifact_settings_without_losing_anything(engine):
    """0029 (step 34): conversations.artifacts_enabled (on) and artifact_versions.incomplete
    (off) are added to the existing rows, no table is rebuilt."""
    run_migrations(engine, "0028")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO artifacts (id, user_id, conversation_id, type, title, created_at,"
                " updated_at) VALUES ('art_000001', 1, 1, 'html', 'Page', '2026-11-22',"
                " '2026-11-22')"
            )
        )
        c.execute(
            text(
                "INSERT INTO artifact_versions (artifact_id, number, content, author, message_id,"
                " created_at) VALUES ('art_000001', 1, '<p/>', 'llm', 2, '2026-11-22')"
            )
        )
    before = counts(engine)
    run_migrations(engine)
    assert counts(engine) == before
    with engine.connect() as c:
        assert c.execute(text("SELECT artifacts_enabled FROM conversations")).scalar() == 1
        row = c.execute(text("SELECT content, message_id, incomplete FROM artifact_versions"))
        assert row.one() == ("<p/>", 2, 0)


def test_0030_adds_the_visuals_switch_without_losing_anything(engine):
    """0030 (step 36a): conversations.visuals_enabled (on) is added to the existing rows."""
    run_migrations(engine, "0029")
    fill_at_0007(engine)
    before = counts(engine)
    run_migrations(engine)
    assert counts(engine) == before
    with engine.connect() as c:
        assert c.execute(text("SELECT visuals_enabled FROM conversations")).scalar() == 1


def test_0031_adds_the_autofix_switch_without_losing_anything(engine):
    """0031 (step 36b): conversations.autofix_enabled (on) is added to the existing rows."""
    run_migrations(engine, "0030")
    fill_at_0007(engine)
    before = counts(engine)
    run_migrations(engine)
    assert counts(engine) == before
    with engine.connect() as c:
        assert c.execute(text("SELECT autofix_enabled FROM conversations")).scalar() == 1


def test_0033_puts_every_conversation_in_its_owners_personal_workspace(engine):
    """0033 (step 40) rebuilds `conversations`: nothing may be lost, columns and links stay."""
    run_migrations(engine, "0032")
    fill_at_0007(engine)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO users (id, username, username_key, display_name, password_hash,"
                " role, is_active, must_change_password, created_at, public_id) VALUES"
                " (2, 'bob', 'bob', 'Bob', 'x', 'user', 1, 0, '2026-11-19', 'bobbobbobbob'),"
                " (3, 'zoe', 'zoe', 'Zoé', 'x', 'user', 1, 0, '2026-11-19', 'zoezoezoezoe')"
            )
        )
        c.execute(
            text(
                "INSERT INTO conversations (id, user_id, title, public_id, mcp_enabled,"
                " allowed_tools, reasoning_level, cards_enabled, last_provider_id, last_model,"
                " created_at, updated_at) VALUES (2, 2, 'De Bob', 'convdebob123', 1,"
                " '[\"calculator\"]', 'high', 0, 1, 'qwen', '2026-11-19', '2026-11-20')"
            )
        )
        c.execute(
            text(
                "INSERT INTO artifacts (id, user_id, conversation_id, type, title, created_at,"
                " updated_at) VALUES ('art_000001', 1, 1, 'html', 'Page', '2026-11-22',"
                " '2026-11-22')"
            )
        )
    before = counts(engine)
    with engine.connect() as c:
        old = [dict(r) for r in c.execute(text("SELECT * FROM conversations")).mappings()]

    run_migrations(engine, "0033")

    assert counts(engine) == before
    with engine.begin() as c:
        new = [dict(r) for r in c.execute(text("SELECT * FROM conversations")).mappings()]
        assert [{k: v for k, v in r.items() if k != "workspace_id"} for r in new] == old
        owners = c.execute(
            text(
                "SELECT c.title, w.user_id, w.name FROM conversations c"
                " JOIN workspaces w ON w.id = c.workspace_id ORDER BY c.id"
            )
        ).all()
        assert owners == [("Essai", 1, "Personnel"), ("De Bob", 2, "Personnel")]
        ids = c.execute(text("SELECT public_id FROM workspaces")).scalars().all()
        assert len(set(ids)) == 3 and all(len(i) == 12 for i in ids)  # Zoé has hers too
        assert c.execute(text("PRAGMA foreign_key_check")).all() == []
        indexes = c.execute(
            text("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='conversations'")
        ).scalars()
        assert {
            "ix_conversations_public_id",
            "ix_conversations_user_id",
            "ix_conversations_updated_at",
            "ix_conversations_workspace_id",
        } <= set(indexes)
    with pytest.raises(Exception, match="NOT NULL"), engine.begin() as c:
        c.execute(text("UPDATE conversations SET workspace_id = NULL"))
    with engine.begin() as c:  # the links still delete what depends on a conversation
        c.execute(text("DELETE FROM workspaces WHERE user_id = 1"))
        assert c.execute(text("SELECT count(*) FROM messages")).scalar() == 0
        assert c.execute(text("SELECT count(*) FROM artifacts")).scalar() == 0
        assert c.execute(text("SELECT count(*) FROM conversations")).scalar() == 1


def test_0033_can_be_undone(engine):
    from alembic import command

    from llamatch.db import alembic_config

    run_migrations(engine, "0032")
    fill_at_0007(engine)
    before = counts(engine)
    run_migrations(engine)
    with engine.connect() as connection:
        connection.execution_options(isolation_level="AUTOCOMMIT")
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        cfg = alembic_config(str(engine.url))
        cfg.attributes["connection"] = connection
        command.downgrade(cfg, "0032")
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")
    assert counts(engine) == before


def test_0034_adds_personas_without_losing_anything(engine):
    """0034 (step 42) rebuilds `conversations` once more; undone, everything is still there."""
    from alembic import command

    from llamatch.db import alembic_config

    def rows() -> list[dict]:
        with engine.connect() as c:
            found = c.execute(text("SELECT * FROM conversations")).mappings()
            return [{k: v for k, v in r.items() if k != "persona_id"} for r in found]

    run_migrations(engine, "0032")
    fill_at_0007(engine)
    run_migrations(engine, "0033")
    before, old = counts(engine), rows()
    run_migrations(engine, "0034")
    assert (counts(engine), rows()) == (before, old)
    with engine.begin() as c:
        assert c.execute(text("SELECT persona_id FROM conversations")).scalars().all() == [None]
        assert c.execute(text("PRAGMA foreign_key_check")).all() == []
        c.execute(
            text(
                "INSERT INTO personas (id, public_id, user_id, name, model, created_at, updated_at)"
                " VALUES (1, 'profprofprof', 1, 'Prof', 'm', '2026-12-31', '2026-12-31')"
            )
        )
        c.execute(text("UPDATE conversations SET persona_id = 1"))
        c.execute(text("DELETE FROM personas"))
        assert c.execute(text("SELECT persona_id FROM conversations")).scalars().all() == [None]
    with engine.connect() as connection:
        connection.execution_options(isolation_level="AUTOCOMMIT")
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        cfg = alembic_config(str(engine.url))
        cfg.attributes["connection"] = connection
        command.downgrade(cfg, "0033")
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")
    assert (counts(engine), rows()) == (before, old)


def test_0035_adds_the_documents_without_losing_anything(engine):
    run_migrations(engine, "0032")
    fill_at_0007(engine)
    run_migrations(engine, "0034")
    before = counts(engine)
    run_migrations(engine, "0035")
    assert counts(engine) == before
    with engine.connect() as c:
        assert c.execute(text("SELECT count(*) FROM documents")).scalar() == 0


def test_0037_adds_the_documents_switch_without_losing_anything(engine):
    run_migrations(engine, "0032")
    fill_at_0007(engine)
    run_migrations(engine, "0036")
    before = counts(engine)
    run_migrations(engine, "0037")
    assert counts(engine) == before
    with engine.connect() as c:
        assert c.execute(text("SELECT documents_enabled FROM conversations")).scalars().all() == [1]
        assert c.execute(text("PRAGMA foreign_key_check")).all() == []


def test_0038_adds_the_embedding_servers_without_losing_anything(engine):
    run_migrations(engine, "0032")
    fill_at_0007(engine)
    run_migrations(engine, "0037")
    before = counts(engine)
    run_migrations(engine, "0038")
    after = counts(engine)
    assert after.pop("embedding_servers", 0) == 0
    assert after == before


def test_0039_adds_the_commands_without_losing_anything(engine):
    run_migrations(engine, "0032")
    fill_at_0007(engine)
    run_migrations(engine, "0038")
    before = counts(engine)
    run_migrations(engine, "0039")
    after = counts(engine)
    assert after.pop("commands", 0) == 0
    assert after == before


def test_0040_adds_the_dictation_choice_without_losing_anything(engine):
    run_migrations(engine, "0032")
    fill_at_0007(engine)
    run_migrations(engine, "0039")
    with engine.begin() as db:
        user = db.execute(text("SELECT id FROM users")).scalars().first()
        db.execute(
            text(
                "INSERT INTO user_preferences (user_id, theme, language, updated_at)"
                " VALUES (:user, 'dark', 'de', '2026-01-01')"
            ),
            {"user": user},
        )
    before = counts(engine)
    run_migrations(engine)
    assert counts(engine) == before
    with engine.connect() as db:
        row = db.execute(text("SELECT theme, language, dictation_send FROM user_preferences")).one()
    assert tuple(row) == ("dark", "de", 0)
