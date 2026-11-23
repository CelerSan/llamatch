from sqlmodel import select

from llamatch.models import User
from llamatch.security import verify_password
from tests.conftest import SETUP_CODE

ADMIN = {
    "username": "admin",
    "display_name": "Administrateur",
    "password": "a-very-long-pass",
    "setup_code": SETUP_CODE,
}


async def test_needs_setup_while_no_account(client):
    response = await client.get("/api/setup/status")
    assert response.status_code == 200
    assert response.json() == {"needs_setup": True}


async def test_first_account_is_admin(client, db_session):
    response = await client.post("/api/setup", json=ADMIN)
    assert response.status_code == 201
    body = response.json()
    assert body["role"] == "admin"
    assert body["username"] == "admin"
    assert "password" not in body and "password_hash" not in body

    user = db_session.exec(select(User)).one()
    assert user.role == "admin"
    assert user.password_hash != ADMIN["password"]
    assert verify_password(user.password_hash, ADMIN["password"])

    status = await client.get("/api/setup/status")
    assert status.json() == {"needs_setup": False}


async def test_second_setup_is_refused_with_409(client):
    assert (await client.post("/api/setup", json=ADMIN)).status_code == 201
    other = {**ADMIN, "username": "intruder"}
    response = await client.post("/api/setup", json=other)
    assert response.status_code == 409
    assert response.json()["detail"] == "L'installation a déjà été faite."


async def test_setup_rejects_short_password(client):
    response = await client.post("/api/setup", json={**ADMIN, "password": "short"})
    assert response.status_code == 422
    assert "10 caractères" in response.json()["detail"]
    assert (await client.get("/api/setup/status")).json() == {"needs_setup": True}


async def test_setup_rejects_invalid_username(client):
    response = await client.post("/api/setup", json={**ADMIN, "username": "a b"})
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)
