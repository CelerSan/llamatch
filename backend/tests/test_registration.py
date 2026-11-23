import pytest
from sqlmodel import Session, select

from llamatch.models import AuditLog, User

NEW = {"username": "dora", "display_name": "Dora", "password": "dora-password-1"}


async def set_mode(admin_client, mode: str) -> None:
    response = await admin_client.patch("/api/admin/settings", json={"registration_mode": mode})
    assert response.status_code == 200
    assert response.json() == {"registration_mode": mode}


async def test_registration_is_closed_by_default(admin_client, client):
    assert (await client.get("/api/auth/registration")).json() == {"mode": "closed"}
    response = await client.post("/api/auth/register", json=NEW)
    assert response.status_code == 403
    assert "fermées" in response.json()["detail"]


async def test_registration_with_approval_creates_a_pending_account(app, admin_client, client):
    await set_mode(admin_client, "approval")
    assert (await client.get("/api/auth/registration")).json() == {"mode": "approval"}
    response = await client.post("/api/auth/register", json=NEW)
    assert response.status_code == 201
    assert response.json()["role"] == "pending"
    # Logged in, but restricted until an administrator approves the account.
    assert (await client.get("/api/auth/me")).json()["role"] == "pending"
    assert (await client.get("/api/auth/sessions")).status_code == 403

    users = (await admin_client.get("/api/admin/users")).json()
    dora = next(u for u in users if u["username"] == "dora")
    approved = await admin_client.patch(f"/api/admin/users/{dora['id']}", json={"role": "user"})
    assert approved.status_code == 200
    assert (await client.get("/api/auth/sessions")).status_code == 200

    with Session(app.state.engine) as s:
        actions = [a.action for a in s.exec(select(AuditLog)).all()]
    assert "user.registered" in actions
    assert "user.approved" in actions


async def test_open_registration_creates_a_usable_account(admin_client, client):
    await set_mode(admin_client, "open")
    response = await client.post("/api/auth/register", json=NEW)
    assert response.status_code == 201
    assert response.json()["role"] == "user"
    assert (await client.get("/api/auth/sessions")).status_code == 200


@pytest.mark.parametrize(
    ("payload", "message"),
    [
        ({**NEW, "password": "short"}, "10 caractères"),
        ({**NEW, "username": "x"}, "identifiant"),
        ({**NEW, "username": "ADMIN"}, "déjà utilisé"),
    ],
)
async def test_registration_validation(admin_client, client, payload, message):
    await set_mode(admin_client, "open")
    response = await client.post("/api/auth/register", json=payload)
    assert response.status_code == 422
    assert message in response.json()["detail"].lower() or message in response.json()["detail"]


async def test_registration_is_throttled_per_address(app, admin_client):
    await set_mode(admin_client, "open")
    from tests.conftest import new_client

    for i in range(5):
        async with new_client(app) as c:
            payload = {**NEW, "username": f"user{i}"}
            assert (await c.post("/api/auth/register", json=payload)).status_code == 201
    async with new_client(app) as c:
        payload = {**NEW, "username": "user5"}
        assert (await c.post("/api/auth/register", json=payload)).status_code == 429
    with Session(app.state.engine) as s:
        assert len(s.exec(select(User)).all()) == 6  # admin + 5


async def test_invalid_registration_mode_is_refused(admin_client):
    response = await admin_client.patch("/api/admin/settings", json={"registration_mode": "maybe"})
    assert response.status_code == 422
