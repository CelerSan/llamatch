"""Step 33e: the server writes its messages in the language of each request."""

import json
from datetime import UTC, datetime

import pytest
from sqlalchemy import text

from llamatch import i18n
from llamatch.db import run_migrations
from tests.conftest import TEST_PASSWORD, create_account

WRONG = {"username": "nobody", "password": "wrong-password-1"}


@pytest.mark.parametrize(
    ("header", "language"),
    [
        (None, "fr"),  # no header (curl, scripts): the reference language
        ("", "fr"),
        ("de-DE,de;q=0.9,en;q=0.8", "de"),
        ("es-MX", "es"),
        ("ru-RU,ru;q=0.9", "en"),  # a language Llamatch does not have: English
        ("ru;q=0.9,es;q=0.8", "es"),
        ("en;q=0.2,de;q=0.9", "de"),  # weights decide, not the order
        ("fr;q=0, de", "de"),
    ],
)
def test_language_of_a_request(header, language):
    assert i18n.from_header(header) == language


def test_texts_variables_plurals_and_fallbacks():
    assert i18n.t("auth.invalid_credentials", language="en") == "Wrong username or password."
    assert i18n.t("users.password_too_short", language="de", min=10) == (
        "Das Passwort muss mindestens 10 Zeichen lang sein."
    )
    assert i18n.t("auth.too_many_attempts", language="fr", count=1).endswith("1 minute.")
    assert i18n.t("auth.too_many_attempts", language="fr", count=0).endswith("0 minute.")
    assert i18n.t("auth.too_many_attempts", language="en", count=0).endswith("0 minutes.")
    assert i18n.t("auth.too_many_attempts", language="es", count=3).endswith("3 minutos.")
    assert i18n.t("no.such.key", language="de") == "no.such.key"


def test_a_missing_key_falls_back_to_english_then_french(monkeypatch):
    catalogs = {
        "fr": {"only_fr": "français", "both": "français"},
        "en": {"both": "english"},
        "de": {},
    }
    monkeypatch.setattr(i18n, "catalogs", lambda: catalogs)
    assert i18n.t("both", language="de") == "english"
    assert i18n.t("only_fr", language="de") == "français"


def test_every_language_has_every_server_text():
    catalogs = i18n.catalogs()
    assert {"fr", "en", "es", "de"} <= set(catalogs)

    def bases(texts):
        return {key.rsplit("_", 1)[0] if key.endswith(("_one", "_other")) else key for key in texts}

    for language, texts in catalogs.items():
        assert bases(texts) == bases(catalogs["fr"]), language


def test_a_new_language_folder_is_found(tmp_path, monkeypatch):
    for code, name in (("fr", "Français"), ("it", "Italiano")):
        (tmp_path / code).mkdir()
        (tmp_path / code / "meta.json").write_text(json.dumps({"name": name}))
    (tmp_path / "it" / "server.json").write_text(
        json.dumps({"auth": {"login_required": "Accesso richiesto."}})
    )
    (tmp_path / "notes").mkdir()  # no meta.json: not a language
    monkeypatch.setenv("LLAMATCH_LOCALES_DIR", str(tmp_path))
    i18n.catalogs.cache_clear()
    try:
        assert i18n.available() == ["fr", "it"]
        assert i18n.from_header("it-IT") == "it"
        assert i18n.t("auth.login_required", language="it") == "Accesso richiesto."
    finally:
        i18n.catalogs.cache_clear()


async def test_errors_come_in_the_language_asked(client):
    for header, expected in (
        ("de", "Benutzername oder Passwort falsch."),
        ("es-ES", "Usuario o contraseña incorrectos."),
        ("ru", "Wrong username or password."),
        (None, "Identifiant ou mot de passe incorrect."),
    ):
        headers = {"Accept-Language": header} if header else {}
        response = await client.post("/api/auth/login", json=WRONG, headers=headers)
        assert response.status_code == 401
        assert response.json()["detail"] == expected


async def test_validation_and_middleware_messages_are_translated(client, user_client):
    response = await user_client.post(
        "/api/conversations", json={"title": "x" * 300}, headers={"Accept-Language": "en"}
    )
    assert response.status_code == 422
    assert "The title is required" in response.text
    big = {"username": "a", "password": "x" * 100_000}
    response = await client.post("/api/auth/login", json=big, headers={"Accept-Language": "de"})
    assert response.json()["detail"] == "Anfrage zu groß."
    response = await client.get("/api/conversations", headers={"Accept-Language": "es"})
    assert response.json()["detail"] == "Es necesario iniciar sesión."


async def test_each_request_keeps_its_own_language(app, client):
    """Two users in two languages at the same time: each one reads their own."""
    import asyncio

    create_account(app, "alice", "user")
    english = client.post("/api/auth/login", json=WRONG, headers={"Accept-Language": "en"})
    german = client.post("/api/auth/login", json=WRONG, headers={"Accept-Language": "de"})
    answers = await asyncio.gather(english, german)
    assert [a.json()["detail"] for a in answers] == [
        "Wrong username or password.",
        "Benutzername oder Passwort falsch.",
    ]
    ok = await client.post("/api/auth/login", json={"username": "alice", "password": TEST_PASSWORD})
    assert ok.status_code == 200


async def test_markdown_export_in_the_language_asked(user_client):
    conversation = (await user_client.post("/api/conversations", json={"title": "Test"})).json()
    response = await user_client.get(
        f"/api/conversations/{conversation['id']}/export?format=md",
        headers={"Accept-Language": "en"},
    )
    assert "_Exported from Llamatch on " in response.text


def test_export_date_follows_the_language():
    from llamatch.export import _export_date

    moment = datetime(2026, 11, 23, 14, 5, tzinfo=UTC)
    token = i18n._language.set("de")
    try:
        assert _export_date(moment) == "23.11.2026 um 14:05 UTC"
    finally:
        i18n._language.reset(token)
    assert _export_date(moment) == "23/11/2026 à 14:05 UTC"


async def test_builtin_tool_descriptions_follow_the_language(admin_client):
    tools = await admin_client.get("/api/admin/tools", headers={"Accept-Language": "es"})
    calculator = next(t for t in tools.json() if t["name"] == "calculator")
    assert calculator["description"].startswith("Calcula una expresión")
    assert calculator["group"] == "Demostración"


def test_migration_0028_adds_the_language_and_keeps_preferences(data_dir):
    from llamatch.db import make_engine

    data_dir.mkdir(parents=True, exist_ok=True)
    engine = make_engine(f"sqlite:///{data_dir / 'llamatch.db'}")
    run_migrations(engine, "0027")
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO users (id, public_id, username, username_key, display_name,"
                " password_hash, role, is_active, must_change_password, created_at)"
                " VALUES (1, 'abcdefghijkl', 'alice', 'alice', 'Alice', 'x', 'user', 1, 0,"
                " '2026-11-23')"
            )
        )
        c.execute(
            text(
                "INSERT INTO user_preferences (user_id, theme, updated_at)"
                " VALUES (1, 'dark', '2026-11-23')"
            )
        )
    run_migrations(engine)
    with engine.connect() as c:
        row = c.execute(text("SELECT theme, language FROM user_preferences")).one()
    assert tuple(row) == ("dark", "auto")
    engine.dispose()
