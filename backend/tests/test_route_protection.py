"""Access rules checked on EVERY route of the application.

The routes are read from the OpenAPI description, so a route added later is automatically
checked (never use include_in_schema=False on an /api route):
- without a session, every route except a short public whitelist answers 401;
- a simple user gets 403 on every /api/admin/* route;
- a pending account gets 403 everywhere except auth/me and auth/logout;
- an account whose password was reset gets 403 everywhere except me, logout and me/password.
"""

import re

from llamatch.main import create_app
from tests.conftest import log_in, new_client

PUBLIC_ROUTES = {
    ("GET", "/api/health"),
    ("GET", "/api/setup/status"),
    ("POST", "/api/setup"),
    ("POST", "/api/auth/login"),
    ("GET", "/api/auth/registration"),
    ("POST", "/api/auth/register"),
}
PENDING_ALLOWED = {("GET", "/api/auth/me"), ("POST", "/api/auth/logout")}
MUST_CHANGE_ALLOWED = PENDING_ALLOWED | {("POST", "/api/auth/me/password")}
HTTP_METHODS = {"get", "post", "put", "patch", "delete"}


def all_api_routes() -> list[tuple[str, str]]:
    """Every (method, path) of the application, read from its OpenAPI description."""
    routes = []
    for path, operations in create_app().openapi()["paths"].items():
        assert path.startswith("/api/"), f"route outside /api: {path}"
        for method in operations:
            if method in HTTP_METHODS:
                routes.append((method.upper(), path))
    return sorted(routes)


def concrete(path: str) -> str:
    return re.sub(r"\{[^}]+\}", "1", path)


def test_public_whitelist_matches_existing_routes():
    assert set(all_api_routes()) >= PUBLIC_ROUTES


async def test_every_other_route_requires_a_session(client):
    protected = [r for r in all_api_routes() if r not in PUBLIC_ROUTES]
    assert len(protected) >= 14
    for method, path in protected:
        response = await client.request(method, concrete(path), json={})
        assert response.status_code == 401, f"{method} {path} answered {response.status_code}"
        assert response.json()["detail"] == "Connexion requise."


async def test_public_routes_answer_without_session(client):
    assert (await client.get("/api/health")).status_code == 200
    assert (await client.get("/api/setup/status")).status_code == 200
    assert (await client.get("/api/auth/registration")).status_code == 200


async def test_simple_user_gets_403_on_every_admin_route(user_client):
    admin_routes = [r for r in all_api_routes() if r[1].startswith("/api/admin/")]
    assert len(admin_routes) >= 7
    for method, path in admin_routes:
        response = await user_client.request(method, concrete(path), json={})
        assert response.status_code == 403, f"{method} {path} answered {response.status_code}"
        assert response.json()["detail"] == "Réservé aux administrateurs."


async def test_pending_account_gets_403_except_me_and_logout(app):
    async with new_client(app) as pending:
        await log_in(pending, app, "pat", "pending")
        for method, path in all_api_routes():
            if (method, path) in PUBLIC_ROUTES or (method, path) in PENDING_ALLOWED:
                continue
            response = await pending.request(method, concrete(path), json={})
            assert response.status_code == 403, f"{method} {path}: {response.status_code}"
        assert (await pending.get("/api/auth/me")).status_code == 200
        assert (await pending.post("/api/auth/logout")).status_code == 204


async def test_must_change_password_account_gets_403_until_it_changes(app):
    from sqlmodel import Session, select

    from llamatch.models import User

    async with new_client(app) as client:
        await log_in(client, app, "carl", "user")
        with Session(app.state.engine) as s:
            user = s.exec(select(User).where(User.username == "carl")).one()
            user.must_change_password = True
            s.add(user)
            s.commit()
        for method, path in all_api_routes():
            if (method, path) in PUBLIC_ROUTES or (method, path) in MUST_CHANGE_ALLOWED:
                continue
            response = await client.request(method, concrete(path), json={})
            assert response.status_code == 403, f"{method} {path}: {response.status_code}"
        me = (await client.get("/api/auth/me")).json()
        assert me["must_change_password"] is True
