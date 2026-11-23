import hashlib
from datetime import timedelta

from sqlmodel import Session, select

from llamatch.auth import COOKIE_NAME, LoginRateLimiter
from llamatch.models import User, UserSession, utc_now
from tests.conftest import SETUP_CODE, TEST_PASSWORD, create_account, new_client

INVALID = "Identifiant ou mot de passe incorrect."


async def login(client, username="alice", password=TEST_PASSWORD):
    return await client.post("/api/auth/login", json={"username": username, "password": password})


def sessions_in_db(app) -> list[UserSession]:
    with Session(app.state.engine) as s:
        return list(s.exec(select(UserSession)).all())


async def test_login_sets_a_secure_cookie_and_me_works(app, client):
    create_account(app, "Alice")
    response = await login(client, "alice")
    assert response.status_code == 200
    assert response.json()["username"] == "Alice"
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"{COOKIE_NAME}=")
    assert "HttpOnly" in cookie
    assert "SameSite=strict" in cookie
    assert "Max-Age=2592000" in cookie  # 30 days
    me = await client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["display_name"] == "Alice"
    with Session(app.state.engine) as s:
        assert s.exec(select(User)).one().last_login_at is not None


async def test_token_is_never_stored_in_clear(app, client):
    create_account(app, "alice")
    await login(client)
    token = client.cookies[COOKIE_NAME]
    (record,) = sessions_in_db(app)
    assert token not in str(record.model_dump())
    assert record.token_hash == hashlib.sha256(token.encode()).hexdigest()
    assert record.ip == "127.0.0.1"


async def test_logout(app, client):
    create_account(app, "alice")
    await login(client)
    response = await client.post("/api/auth/logout")
    assert response.status_code == 204
    assert sessions_in_db(app) == []
    assert (await client.get("/api/auth/me")).status_code == 401


async def test_expired_session_is_refused(app, client):
    create_account(app, "alice")
    await login(client)
    with Session(app.state.engine) as s:
        record = s.exec(select(UserSession)).one()
        record.expires_at = utc_now() - timedelta(seconds=1)
        s.add(record)
        s.commit()
    assert (await client.get("/api/auth/me")).status_code == 401
    assert sessions_in_db(app) == []


async def test_session_is_renewed_on_use(app, client):
    create_account(app, "alice")
    await login(client)
    old = utc_now() - timedelta(days=10)
    with Session(app.state.engine) as s:
        record = s.exec(select(UserSession)).one()
        record.last_seen_at = old
        record.expires_at = old + timedelta(days=30)
        s.add(record)
        s.commit()
    response = await client.get("/api/auth/me")
    assert response.status_code == 200
    assert COOKIE_NAME in response.headers.get("set-cookie", "")
    (record,) = sessions_in_db(app)
    assert record.expires_at.replace(tzinfo=None) > (utc_now() + timedelta(days=29)).replace(
        tzinfo=None
    )


async def test_invalid_cookie_is_refused(client):
    client.cookies.set(COOKIE_NAME, "forged-token")
    assert (await client.get("/api/auth/me")).status_code == 401


async def test_same_message_for_unknown_user_and_wrong_password(app, client):
    create_account(app, "alice")
    wrong_password = await login(client, "alice", "wrong-password-1")
    unknown_user = await login(client, "nobody", TEST_PASSWORD)
    assert wrong_password.status_code == unknown_user.status_code == 401
    assert wrong_password.json() == unknown_user.json() == {"detail": INVALID}


async def test_inactive_account_gets_the_same_message(app, client):
    create_account(app, "alice")
    with Session(app.state.engine) as s:
        user = s.exec(select(User)).one()
        user.is_active = False
        s.add(user)
        s.commit()
    response = await login(client)
    assert response.status_code == 401
    assert response.json()["detail"] == INVALID


async def test_pending_account_logs_in_but_only_sees_its_status(app, client):
    """Since step 8 a pending account may log in; it then gets 403 almost everywhere
    (see test_route_protection.py)."""
    create_account(app, "alice", role="pending")
    response = await login(client)
    assert response.status_code == 200
    assert response.json()["role"] == "pending"
    assert (await client.get("/api/auth/me")).status_code == 200
    blocked = await client.get("/api/auth/sessions")
    assert blocked.status_code == 403
    assert "validation" in blocked.json()["detail"]


async def test_rate_limit_per_username(app, client):
    create_account(app, "alice")
    for _ in range(5):
        assert (await login(client, "alice", "wrong-password-1")).status_code == 401
    blocked = await login(client, "ALICE", TEST_PASSWORD)  # even the right password
    assert blocked.status_code == 429
    assert "Trop de tentatives" in blocked.json()["detail"]
    assert int(blocked.headers["retry-after"]) > 0


async def test_rate_limit_per_ip(app, client):
    create_account(app, "alice")
    for i in range(5):
        assert (await login(client, f"nobody{i}", "wrong-password-1")).status_code == 401
    assert (await login(client, "alice")).status_code == 429


def test_rate_limiter_window_expires():
    now = [1000.0]
    limiter = LoginRateLimiter(max_failures=5, window=900, clock=lambda: now[0])
    keys = ["user:alice"]
    for _ in range(5):
        limiter.record_failure(keys)
    assert limiter.retry_after(keys) == 900
    now[0] += 600
    assert limiter.retry_after(keys) == 300
    now[0] += 300
    assert limiter.retry_after(keys) == 0


async def test_successful_login_resets_username_failures(app, client):
    create_account(app, "alice")
    for _ in range(4):
        await login(client, "alice", "wrong-password-1")
    assert (await login(client)).status_code == 200
    assert (await login(client, "alice", "wrong-password-1")).status_code == 401


async def test_foreign_origin_is_refused(app, client):
    create_account(app, "alice")
    response = await client.post(
        "/api/auth/login",
        json={"username": "alice", "password": TEST_PASSWORD},
        headers={"Origin": "https://evil.example"},
    )
    assert response.status_code == 403
    assert sessions_in_db(app) == []


async def test_same_origin_is_accepted(app, client):
    create_account(app, "alice")
    response = await client.post(
        "/api/auth/login",
        json={"username": "alice", "password": TEST_PASSWORD},
        headers={"Origin": "http://test"},
    )
    assert response.status_code == 200


async def test_get_requests_ignore_origin(user_client):
    response = await user_client.get("/api/auth/me", headers={"Origin": "https://evil.example"})
    assert response.status_code == 200


async def test_change_password_closes_other_sessions(app, user_client):
    other_device = new_client(app)
    assert (await login(other_device)).status_code == 200
    assert len(sessions_in_db(app)) == 2

    response = await user_client.post(
        "/api/auth/me/password",
        json={"current_password": TEST_PASSWORD, "new_password": "a-new-password-456"},
    )
    assert response.status_code == 204
    assert (await user_client.get("/api/auth/me")).status_code == 200
    assert (await other_device.get("/api/auth/me")).status_code == 401
    assert len(sessions_in_db(app)) == 1
    await other_device.aclose()

    fresh = new_client(app)
    assert (await login(fresh, "alice", TEST_PASSWORD)).status_code == 401
    assert (await login(fresh, "alice", "a-new-password-456")).status_code == 200
    await fresh.aclose()


async def test_change_password_requires_the_current_one(user_client):
    response = await user_client.post(
        "/api/auth/me/password",
        json={"current_password": "wrong-password-1", "new_password": "a-new-password-456"},
    )
    assert response.status_code == 400


async def test_change_password_rules(user_client):
    response = await user_client.post(
        "/api/auth/me/password", json={"current_password": TEST_PASSWORD, "new_password": "short"}
    )
    assert response.status_code == 422
    assert "10 caractères" in response.json()["detail"]


async def test_update_display_name(user_client):
    response = await user_client.patch("/api/auth/me", json={"display_name": "  Alice B.  "})
    assert response.status_code == 200
    assert response.json()["display_name"] == "Alice B."
    assert (await user_client.patch("/api/auth/me", json={"display_name": " "})).status_code == 422


async def test_list_and_close_sessions_remotely(app, user_client):
    other_device = new_client(app)
    await login(other_device)
    sessions = (await user_client.get("/api/auth/sessions")).json()
    assert len(sessions) == 2
    assert [s["current"] for s in sessions].count(True) == 1
    remote = next(s for s in sessions if not s["current"])

    response = await user_client.delete(f"/api/auth/sessions/{remote['id']}")
    assert response.status_code == 204
    assert (await other_device.get("/api/auth/me")).status_code == 401
    assert len((await user_client.get("/api/auth/sessions")).json()) == 1
    await other_device.aclose()


async def test_cannot_close_another_users_session(user_client, other_user_client):
    bob_session = (await other_user_client.get("/api/auth/sessions")).json()[0]
    response = await user_client.delete(f"/api/auth/sessions/{bob_session['id']}")
    assert response.status_code == 404
    assert (await other_user_client.get("/api/auth/me")).status_code == 200


async def test_setup_logs_the_admin_in(client):
    response = await client.post(
        "/api/setup",
        json={
            "username": "admin",
            "display_name": "Admin",
            "password": "a-very-long-pass",
            "setup_code": SETUP_CODE,
        },
    )
    assert response.status_code == 201
    me = await client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["role"] == "admin"


async def test_logged_in_fixtures(admin_client, user_client, other_user_client):
    assert (await admin_client.get("/api/auth/me")).json()["role"] == "admin"
    assert (await user_client.get("/api/auth/me")).json()["username"] == "alice"
    assert (await other_user_client.get("/api/auth/me")).json()["username"] == "bob"


async def test_https_origin_of_the_same_host_is_accepted(app, client):
    """Behind the HTTPS dev server, Origin is https://host while the backend sees plain HTTP."""
    create_account(app, "alice")
    response = await client.post(
        "/api/auth/login",
        json={"username": "alice", "password": TEST_PASSWORD},
        headers={"Origin": "https://test"},
    )
    assert response.status_code == 200


async def test_same_scheme_but_other_port_is_refused(app, client):
    create_account(app, "alice")
    response = await client.post(
        "/api/auth/login",
        json={"username": "alice", "password": TEST_PASSWORD},
        headers={"Origin": "http://test:8080"},
    )
    assert response.status_code == 403


async def test_cookie_secure_flag(app, client, monkeypatch):
    from llamatch.config import get_settings

    monkeypatch.setenv("LLAMATCH_COOKIE_SECURE", "true")
    get_settings.cache_clear()
    create_account(app, "alice")
    response = await login(client)
    assert "Secure" in response.headers["set-cookie"]


def client_from(app, ip: str | None, peer: str = "127.0.0.1"):
    """A client whose requests come from `peer`, relaying `ip` in X-Forwarded-For."""
    from httpx import ASGITransport, AsyncClient

    headers = {"X-Forwarded-For": ip} if ip else {}
    transport = ASGITransport(app=app, client=(peer, 50000))
    return AsyncClient(transport=transport, base_url="http://test", headers=headers)


async def test_real_client_address_is_used_behind_the_local_proxy(app):
    create_account(app, "alice")
    async with client_from(app, "192.168.1.50") as phone:
        assert (await login(phone)).status_code == 200
    (record,) = sessions_in_db(app)
    assert record.ip == "192.168.1.50"


async def test_failed_logins_from_one_device_do_not_block_others(app):
    create_account(app, "alice")
    async with client_from(app, "192.168.1.66") as attacker:
        for i in range(5):
            await login(attacker, f"nobody{i}", "wrong-password-1")
        assert (await login(attacker, "nobody9", "wrong-password-1")).status_code == 429
    async with client_from(app, "192.168.1.50") as phone:
        assert (await login(phone)).status_code == 200


async def test_forwarded_address_from_a_remote_peer_is_ignored(app):
    create_account(app, "alice")
    async with client_from(app, "10.0.0.1", peer="192.168.1.66") as remote:
        assert (await login(remote)).status_code == 200
    (record,) = sessions_in_db(app)
    assert record.ip == "192.168.1.66"
