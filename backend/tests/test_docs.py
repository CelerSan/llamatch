import re


async def test_docs_page_uses_only_local_files(client):
    response = await client.get("/docs")
    assert response.status_code == 200
    html = response.text
    assert "swagger-ui-bundle.js" in html
    external = re.findall(r"""(?:src|href)=["'](https?://[^"']+)""", html)
    assert external == [], f"/docs loads external files: {external}"


async def test_docs_page_has_its_own_policy_without_outside_addresses(client):
    """Step 33b: Swagger UI starts with an inline script; the page allows it, nothing else."""
    csp = (await client.get("/docs")).headers["content-security-policy"]
    assert "script-src 'self' 'unsafe-inline'" in csp
    assert "http" not in csp and "frame-ancestors 'none'" in csp
    api = (await client.get("/api/health")).headers["content-security-policy"]
    assert "unsafe-inline" not in api.split("script-src", 1)[1].split(";", 1)[0]


async def test_swagger_files_are_served_locally(client):
    for name in ("swagger-ui-bundle.js", "swagger-ui.css", "favicon-32x32.png"):
        response = await client.get(f"/docs/static/{name}")
        assert response.status_code == 200, name


async def test_redoc_is_disabled(client):
    assert (await client.get("/redoc")).status_code == 404


async def test_openapi_description_is_available(client):
    response = await client.get("/openapi.json")
    assert response.status_code == 200
    assert response.json()["openapi"].startswith("3.")


async def test_no_api_documentation_in_production(monkeypatch, data_dir):
    """The production image sets LLAMATCH_API_DOCS=false: no /docs, no /openapi.json."""
    from httpx import ASGITransport, AsyncClient

    from llamatch.config import get_settings
    from llamatch.main import create_app

    monkeypatch.setenv("LLAMATCH_API_DOCS", "false")
    get_settings.cache_clear()
    app = create_app()
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c,
    ):
        for address in ("/docs", "/openapi.json", "/docs/static/swagger-ui.css"):
            assert (await c.get(address)).status_code == 404, address
        assert (await c.get("/api/health")).status_code == 200
