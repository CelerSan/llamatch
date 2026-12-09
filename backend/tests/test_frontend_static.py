"""Step 31: the backend serves the built frontend (production image)."""

import pytest
from httpx import ASGITransport, AsyncClient

from llamatch.config import get_settings


@pytest.fixture
def built(tmp_path, monkeypatch):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>Llamatch</title>")
    (static / "assets" / "app-1a2b3c.js").write_text("console.log('llamatch')")
    (static / "favicon.svg").write_text("<svg/>")
    (tmp_path / "secret.txt").write_text("à ne pas servir")
    monkeypatch.setenv("LLAMATCH_STATIC_DIR", str(static))
    get_settings.cache_clear()
    return static


async def client_for():
    from llamatch.main import create_app

    app = create_app()
    lifespan = app.router.lifespan_context(app)
    await lifespan.__aenter__()
    return app, lifespan, AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def test_index_files_and_application_addresses(built):
    app, lifespan, client = await client_for()
    async with client:
        home = await client.get("/")
        assert home.status_code == 200 and "<title>Llamatch</title>" in home.text
        assert home.headers["cache-control"] == "no-cache"
        asset = await client.get("/assets/app-1a2b3c.js")
        assert asset.text == "console.log('llamatch')"
        assert asset.headers["cache-control"] == "public, max-age=31536000, immutable"
        assert "javascript" in asset.headers["content-type"]
        assert (await client.get("/favicon.svg")).text == "<svg/>"
        for address in ("/c/12", "/admin/models", "/login"):
            page = await client.get(address)
            assert page.status_code == 200 and "<title>Llamatch</title>" in page.text
        # The API is untouched: its routes, its JSON 404s, the API documentation.
        assert (await client.get("/api/health")).json()["status"] == "ok"
        missing = await client.get("/api/nexiste-pas")
        assert missing.status_code == 404 and missing.json() == {"detail": "Not Found"}
        assert (await client.get("/api/admin/users")).status_code == 401
        assert (await client.get("/docs")).status_code == 200
    await lifespan.__aexit__(None, None, None)


async def test_never_outside_the_folder(built):
    app, lifespan, client = await client_for()
    async with client:
        for address in ("/../secret.txt", "/assets/../../secret.txt", "/%2e%2e/secret.txt"):
            response = await client.get(address)
            assert "à ne pas servir" not in response.text
    await lifespan.__aexit__(None, None, None)


async def test_without_a_built_frontend_nothing_changes(tmp_path, monkeypatch):
    monkeypatch.setenv("LLAMATCH_STATIC_DIR", str(tmp_path / "vide"))
    get_settings.cache_clear()
    app, lifespan, client = await client_for()
    async with client:
        assert (await client.get("/")).status_code == 404
        assert (await client.get("/c/12")).status_code == 404
    await lifespan.__aexit__(None, None, None)


async def test_the_artifact_frame_has_its_own_policy(built):
    """Step 35: the artifact frame page may be framed by Llamatch, runs the artifact's inline
    scripts and loads nothing; every other page keeps the application's policy."""
    (built / "artifact-frame.html").write_text("<!doctype html><script>/* frame */</script>")
    app, lifespan, client = await client_for()
    async with client:
        frame = await client.get("/artifact-frame.html")
        assert frame.status_code == 200 and "frame" in frame.text
        policy = frame.headers["content-security-policy"]
        assert policy.startswith("default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval';")
        assert "connect-src 'none'" in policy and "form-action 'none'" in policy
        assert policy.endswith("frame-ancestors 'self'")
        assert "'self'" not in policy.removesuffix("frame-ancestors 'self'")
        assert frame.headers["x-frame-options"] == "SAMEORIGIN"
        assert frame.headers["x-content-type-options"] == "nosniff"  # the others stay
        home = await client.get("/")
        assert "frame-ancestors 'none'" in home.headers["content-security-policy"]
        assert "script-src 'self'" in home.headers["content-security-policy"]
        assert home.headers["x-frame-options"] == "DENY"
    await lifespan.__aexit__(None, None, None)
