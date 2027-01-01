from llamatch import __version__


async def test_health_returns_ok(client):
    response = await client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["version"] == __version__ == "1.0.0"


async def test_health_reports_database_ok(client):
    response = await client.get("/api/health")
    assert response.json()["db"] == "ok"


async def test_unknown_route_returns_json_404(client):
    response = await client.get("/api/does-not-exist")
    assert response.status_code == 404
    assert response.headers["content-type"].startswith("application/json")
    assert "detail" in response.json()
