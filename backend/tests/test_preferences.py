"""Step 28: the theme is remembered per user. Step 33e: the language too."""

from sqlmodel import Session, select

from llamatch.models import User, UserPreferences


async def test_theme_is_system_by_default_then_remembered(user_client):
    assert (await user_client.get("/api/preferences")).json()["theme"] == "system"
    saved = await user_client.put("/api/preferences", json={"theme": "dark"})
    assert saved.status_code == 200
    assert saved.json()["theme"] == "dark"
    assert (await user_client.get("/api/preferences")).json()["theme"] == "dark"
    await user_client.put("/api/preferences", json={"theme": "light"})
    assert (await user_client.get("/api/preferences")).json()["theme"] == "light"


async def test_unknown_theme_is_refused(user_client):
    response = await user_client.put("/api/preferences", json={"theme": "rose"})
    assert response.status_code == 422


async def test_each_user_has_their_own_theme(user_client, other_user_client):
    await user_client.put("/api/preferences", json={"theme": "dark"})
    assert (await other_user_client.get("/api/preferences")).json()["theme"] == "system"
    await other_user_client.put("/api/preferences", json={"theme": "light"})
    assert (await user_client.get("/api/preferences")).json()["theme"] == "dark"


# --- language (step 33e) ---------------------------------------------------------------


async def test_language_is_automatic_by_default_then_remembered(user_client):
    assert (await user_client.get("/api/preferences")).json() == {
        "theme": "system",
        "language": "auto",
    }
    saved = await user_client.put("/api/preferences", json={"language": "de"})
    assert saved.json() == {"theme": "system", "language": "de"}
    # Saving the theme alone keeps the language (and the other way round).
    await user_client.put("/api/preferences", json={"theme": "dark"})
    assert (await user_client.get("/api/preferences")).json() == {
        "theme": "dark",
        "language": "de",
    }
    await user_client.put("/api/preferences", json={"language": "auto"})
    assert (await user_client.get("/api/preferences")).json()["language"] == "auto"


async def test_unknown_language_is_refused(user_client):
    response = await user_client.put("/api/preferences", json={"language": "xx"})
    assert response.status_code == 422
    assert "Langue inconnue" in response.text


async def test_each_user_has_their_own_language(user_client, other_user_client):
    await user_client.put("/api/preferences", json={"language": "es"})
    assert (await other_user_client.get("/api/preferences")).json()["language"] == "auto"


async def test_preferences_are_deleted_with_the_account(app, admin_client, user_client):
    await user_client.put("/api/preferences", json={"theme": "dark"})
    with Session(app.state.engine) as s:
        alice = s.exec(select(User).where(User.username == "alice")).one()
    assert (await admin_client.delete(f"/api/admin/users/{alice.public_id}")).status_code == 204
    with Session(app.state.engine) as s:
        assert s.exec(select(UserPreferences)).all() == []
