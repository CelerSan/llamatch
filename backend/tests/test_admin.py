from sqlmodel import Session, select

from llamatch.models import AuditLog, User, UserSession
from tests.conftest import TEST_PASSWORD, new_client


def audit_actions(app) -> list[str]:
    with Session(app.state.engine) as s:
        return [a.action for a in s.exec(select(AuditLog).order_by(AuditLog.id)).all()]


async def user_id(admin_client, username: str) -> int:
    users = (await admin_client.get("/api/admin/users")).json()
    return next(u["id"] for u in users if u["username"] == username)


async def create(admin_client, username="alice", role="user") -> dict:
    response = await admin_client.post(
        "/api/admin/users", json={"username": username, "display_name": "A", "role": role}
    )
    assert response.status_code == 201, response.text
    return response.json()


# --- listing and creation ----------------------------------------------------


async def test_list_and_search_users(admin_client, user_client, other_user_client):
    users = (await admin_client.get("/api/admin/users")).json()
    assert [u["username"] for u in users] == ["admin", "alice", "bob"]
    assert "password_hash" not in users[0]
    found = (await admin_client.get("/api/admin/users", params={"q": "BO"})).json()
    assert [u["username"] for u in found] == ["bob"]


async def test_create_account_with_temporary_password(app, admin_client):
    created = await create(admin_client, "carol")
    temporary = created["temporary_password"]
    assert len(temporary) >= 10
    assert created["user"]["must_change_password"] is True
    assert created["user"]["role"] == "user"

    async with new_client(app) as carol:
        login = await carol.post(
            "/api/auth/login", json={"username": "carol", "password": temporary}
        )
        assert login.status_code == 200
        assert login.json()["must_change_password"] is True
        # Must change the password before anything else.
        assert (await carol.get("/api/auth/sessions")).status_code == 403
        changed = await carol.post(
            "/api/auth/me/password",
            json={"current_password": temporary, "new_password": "carol-password-1"},
        )
        assert changed.status_code == 204
        assert (await carol.get("/api/auth/me")).json()["must_change_password"] is False
        assert (await carol.get("/api/auth/sessions")).status_code == 200
    assert "user.created" in audit_actions(app)


async def test_create_duplicate_is_refused(admin_client):
    response = await admin_client.post(
        "/api/admin/users", json={"username": "ADMIN", "display_name": "X"}
    )
    assert response.status_code == 422


# --- roles ---------------------------------------------------------------------


async def test_change_role(app, admin_client, user_client):
    alice = await user_id(admin_client, "alice")
    response = await admin_client.patch(f"/api/admin/users/{alice}", json={"role": "admin"})
    assert response.status_code == 200
    assert response.json()["role"] == "admin"
    assert (await user_client.get("/api/admin/users")).status_code == 200
    assert audit_actions(app)[-1] == "user.role_changed"


async def test_cannot_demote_the_last_admin(admin_client):
    me = await user_id(admin_client, "admin")
    response = await admin_client.patch(f"/api/admin/users/{me}", json={"role": "user"})
    assert response.status_code == 409
    assert "dernier administrateur" in response.json()["detail"]


async def test_can_demote_an_admin_when_another_remains(admin_client):
    await create(admin_client, "second", role="admin")
    me = await user_id(admin_client, "admin")
    response = await admin_client.patch(f"/api/admin/users/{me}", json={"role": "user"})
    assert response.status_code == 200


# --- activation ----------------------------------------------------------------


async def test_deactivating_closes_sessions_immediately(app, admin_client, user_client):
    alice = await user_id(admin_client, "alice")
    assert (await user_client.get("/api/auth/me")).status_code == 200
    response = await admin_client.patch(f"/api/admin/users/{alice}", json={"is_active": False})
    assert response.status_code == 200
    assert response.json()["is_active"] is False
    assert (await user_client.get("/api/auth/me")).status_code == 401
    with Session(app.state.engine) as s:
        assert s.exec(select(UserSession).where(UserSession.user_id == alice)).all() == []
    # Cannot log in again while deactivated.
    async with new_client(app) as c:
        login = await c.post(
            "/api/auth/login", json={"username": "alice", "password": TEST_PASSWORD}
        )
        assert login.status_code == 401

    reactivated = await admin_client.patch(f"/api/admin/users/{alice}", json={"is_active": True})
    assert reactivated.json()["is_active"] is True
    assert audit_actions(app)[-2:] == ["user.deactivated", "user.reactivated"]


async def test_cannot_deactivate_the_last_admin(admin_client):
    me = await user_id(admin_client, "admin")
    response = await admin_client.patch(f"/api/admin/users/{me}", json={"is_active": False})
    assert response.status_code == 409


# --- password reset ------------------------------------------------------------


async def test_reset_password_forces_a_change_at_next_login(app, admin_client, user_client):
    alice = await user_id(admin_client, "alice")
    response = await admin_client.post(f"/api/admin/users/{alice}/reset-password")
    assert response.status_code == 200
    temporary = response.json()["temporary_password"]
    # Existing sessions are closed and the old password no longer works.
    assert (await user_client.get("/api/auth/me")).status_code == 401
    async with new_client(app) as c:
        old = await c.post("/api/auth/login", json={"username": "alice", "password": TEST_PASSWORD})
        assert old.status_code == 401
        new = await c.post("/api/auth/login", json={"username": "alice", "password": temporary})
        assert new.json()["must_change_password"] is True
        assert (await c.get("/api/auth/sessions")).status_code == 403
    assert audit_actions(app)[-1] == "user.password_reset"


# --- deletion ------------------------------------------------------------------


async def test_delete_account_and_its_data(app, admin_client, user_client):
    alice = await user_id(admin_client, "alice")
    response = await admin_client.delete(f"/api/admin/users/{alice}")
    assert response.status_code == 204
    with Session(app.state.engine) as s:
        assert s.get(User, alice) is None
        assert s.exec(select(UserSession).where(UserSession.user_id == alice)).all() == []
        entry = s.exec(select(AuditLog).order_by(AuditLog.id.desc())).first()
        assert entry.action == "user.deleted"
        assert entry.target_username == "alice"
    assert (await user_client.get("/api/auth/me")).status_code == 401


async def test_admin_cannot_delete_itself(admin_client):
    await create(admin_client, "second", role="admin")
    me = await user_id(admin_client, "admin")
    response = await admin_client.delete(f"/api/admin/users/{me}")
    assert response.status_code == 409
    assert "propre compte" in response.json()["detail"]


async def test_an_admin_can_delete_another_admin(admin_client):
    second = await create(admin_client, "second", role="admin")
    response = await admin_client.delete(f"/api/admin/users/{second['user']['id']}")
    assert response.status_code == 204


async def test_last_active_admin_detection(app, admin_client):
    """The guard counts ACTIVE admins only: a deactivated admin does not count."""
    from llamatch.users import is_last_active_admin

    second = await create(admin_client, "second", role="admin")
    with Session(app.state.engine) as s:
        admin = s.exec(select(User).where(User.username == "admin")).one()
        assert not is_last_active_admin(s, admin)
    await admin_client.patch(f"/api/admin/users/{second['user']['id']}", json={"is_active": False})
    with Session(app.state.engine) as s:
        admin = s.exec(select(User).where(User.username == "admin")).one()
        assert is_last_active_admin(s, admin)
    me = await user_id(admin_client, "admin")
    response = await admin_client.patch(f"/api/admin/users/{me}", json={"role": "user"})
    assert response.status_code == 409


async def test_unknown_account_returns_404(admin_client):
    assert (await admin_client.patch("/api/admin/users/999", json={})).status_code == 404
    assert (await admin_client.delete("/api/admin/users/999")).status_code == 404


async def test_audit_log_lists_actions(admin_client):
    await create(admin_client, "erin")
    entries = (await admin_client.get("/api/admin/audit")).json()
    assert entries[0]["action"] == "user.created"
    assert entries[0]["actor_username"] == "admin"
    assert entries[0]["target_username"] == "erin"
    assert entries[0]["details"] == {"role": "user"}
