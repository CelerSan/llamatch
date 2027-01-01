"""Step 33b — security before publication: HTTP headers, request size limits, password
limits, first-run setup code, outgoing address guard (SSRF), secrets never sent to a new
server."""

import asyncio
import ipaddress
import logging

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlmodel import select

from llamatch import net_guard, security
from llamatch.config import get_settings
from llamatch.models import User
from tests.conftest import SETUP_CODE, TEST_PASSWORD, create_account

ADMIN_SETUP = {
    "username": "admin",
    "display_name": "Admin",
    "password": "a-very-long-pass",
    "setup_code": SETUP_CODE,
}


def block_private(monkeypatch, on: bool = True) -> None:
    monkeypatch.setenv("LLAMATCH_BLOCK_PRIVATE_URLS", "true" if on else "false")
    get_settings.cache_clear()


def fake_dns(monkeypatch, table: dict[str, list[str]]) -> None:
    """Name resolution without any network (rule 5)."""

    async def resolve(host: str, port: int) -> list[str]:
        if host not in table:
            raise OSError("unknown name")
        return table[host]

    monkeypatch.setattr(net_guard, "resolve", resolve)


# --- security headers ------------------------------------------------------------------


async def test_every_response_has_the_security_headers(client):
    for response in (
        await client.get("/api/health"),
        await client.get("/api/auth/me"),  # an error answer too
    ):
        headers = response.headers
        csp = headers["content-security-policy"]
        assert "default-src 'self'" in csp and "script-src 'self'" in csp
        assert "img-src 'self' data: blob:" in csp  # never an outside image
        assert "frame-ancestors 'none'" in csp and "object-src 'none'" in csp
        assert "unsafe-eval" not in csp
        assert headers["x-frame-options"] == "DENY"
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["referrer-policy"] == "no-referrer"
        assert "camera=()" in headers["permissions-policy"]
        # Dictation (step 65): the microphone, for Llamatch's own pages only.
        assert "microphone=(self)" in headers["permissions-policy"]
        assert "strict-transport-security" not in headers  # plain HTTP: no HSTS


async def test_hsts_only_over_https(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as c:
        response = await c.get("/api/health")
    assert response.headers["strict-transport-security"] == "max-age=31536000"


async def test_hsts_behind_a_trusted_https_proxy(client):
    # The test client comes from 127.0.0.1, a trusted proxy by default.
    response = await client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
    assert "strict-transport-security" in response.headers


async def test_built_frontend_pages_have_the_headers(tmp_path, monkeypatch, data_dir):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><div id=root></div>")
    (static / "assets" / "app.js").write_text("console.log(1)")
    monkeypatch.setenv("LLAMATCH_STATIC_DIR", str(static))
    get_settings.cache_clear()
    from llamatch.main import create_app

    application = create_app()
    async with (
        application.router.lifespan_context(application),
        AsyncClient(transport=ASGITransport(app=application), base_url="http://localhost") as c,
    ):
        for path in ("/", "/c/abc", "/assets/app.js"):
            response = await c.get(path)
            assert response.status_code == 200, path
            assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
            assert response.headers["x-frame-options"] == "DENY"


async def test_attachment_keeps_its_own_cache_header(user_client):
    import base64

    upload = await user_client.post(
        "/api/attachments",
        json={"filename": "note.txt", "data_base64": base64.b64encode(b"bonjour").decode()},
    )
    response = await user_client.get(f"/api/attachments/{upload.json()['id']}")
    assert response.headers["cache-control"] == "private, max-age=86400"
    assert "content-security-policy" in response.headers


# --- request size limits ---------------------------------------------------------------


async def test_a_huge_login_is_refused_before_being_read(client):
    big = {"username": "admin", "password": "x" * 100_000}
    response = await client.post("/api/auth/login", json=big)
    assert response.status_code == 413
    assert response.json()["detail"] == "Requête trop volumineuse."
    for path in ("/api/setup", "/api/auth/register"):
        assert (await client.post(path, json=big)).status_code == 413


async def test_a_body_without_length_is_counted(client):
    async def pieces():
        for _ in range(20):
            yield b"x" * 10_000

    response = await client.post(
        "/api/auth/login", content=pieces(), headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 413


async def test_uploads_are_limited_to_the_largest_file(monkeypatch, user_client):
    monkeypatch.setenv("LLAMATCH_MAX_UPLOAD_MB", "1")
    get_settings.cache_clear()
    response = await user_client.post(
        "/api/attachments", json={"filename": "a.txt", "data_base64": "A" * 3_000_000}
    )
    assert response.status_code == 413
    # A file just under the limit still reaches the usual checks (and is accepted).
    import base64

    ok = base64.b64encode(b"a" * 900_000).decode()
    response = await user_client.post(
        "/api/attachments", json={"filename": "a.txt", "data_base64": ok}
    )
    assert response.status_code == 201, response.text


async def test_normal_messages_are_not_limited(admin_client):
    created = await admin_client.post("/api/conversations", json={"title": "x" * 200})
    assert created.status_code == 201


# --- passwords ---------------------------------------------------------------------------


async def test_a_very_long_password_is_never_hashed(app, client, monkeypatch):
    create_account(app, "admin", "admin")
    calls = []

    class Spy:
        def verify(self, *args):
            calls.append(args)
            return True

    monkeypatch.setattr(security, "_hasher", Spy())
    response = await client.post(
        "/api/auth/login", json={"username": "admin", "password": "y" * 5000}
    )
    assert response.status_code == 401
    assert calls == []


async def test_passwords_longer_than_1024_are_refused(user_client):
    response = await user_client.post(
        "/api/auth/me/password",
        json={"current_password": TEST_PASSWORD, "new_password": "z" * 1025},
    )
    assert response.status_code == 422
    assert "au plus 1024 caractères" in response.json()["detail"]
    ok = await user_client.post(
        "/api/auth/me/password",
        json={"current_password": TEST_PASSWORD, "new_password": "z" * 1024},
    )
    assert ok.status_code == 204


def test_hashes_run_at_most_four_at_a_time(monkeypatch):
    import threading
    import time

    running, peak = 0, 0
    lock = threading.Lock()

    def slow_hash(_password):
        nonlocal running, peak
        with lock:
            running += 1
            peak = max(peak, running)
        time.sleep(0.05)
        with lock:
            running -= 1
        return "hash"

    class Slow:
        hash = staticmethod(slow_hash)

    monkeypatch.setattr(security, "_hasher", Slow())
    threads = [
        threading.Thread(target=security.hash_password, args=("a-long-password",))
        for _ in range(12)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert peak == security.HASH_SLOTS == 4


# --- first-run setup code ---------------------------------------------------------------


async def test_setup_without_the_right_code_is_refused(client, db_session):
    for code in ("", "mauvais-code"):
        response = await client.post("/api/setup", json={**ADMIN_SETUP, "setup_code": code})
        assert response.status_code == 403
        assert "journal du serveur" in response.json()["detail"]
    assert db_session.exec(select(User)).all() == []
    assert (await client.get("/api/setup/status")).json() == {"needs_setup": True}


async def test_setup_code_attempts_are_limited(client):
    for _ in range(5):
        await client.post("/api/setup", json={**ADMIN_SETUP, "setup_code": "faux"})
    response = await client.post("/api/setup", json=ADMIN_SETUP)  # even the right one
    assert response.status_code == 429


async def test_random_setup_code_is_written_in_the_log(monkeypatch, caplog, data_dir):
    monkeypatch.delenv("LLAMATCH_SETUP_CODE")
    get_settings.cache_clear()
    from llamatch.main import create_app

    application = create_app()
    logging.getLogger().addHandler(caplog.handler)  # create_app() resets the log handlers
    with caplog.at_level(logging.WARNING, logger="llamatch.setup"):
        async with application.router.lifespan_context(application):
            code = application.state.setup_code
            assert code and len(code) == 14
            assert code in caplog.text
            async with AsyncClient(
                transport=ASGITransport(app=application), base_url="http://test"
            ) as c:
                upper = {**ADMIN_SETUP, "setup_code": f" {code.upper()} "}
                assert (await c.post("/api/setup", json=upper)).status_code == 201
            assert application.state.setup_code is None


async def test_no_setup_code_once_an_account_exists(app, data_dir, caplog):
    create_account(app, "admin", "admin")
    from llamatch.main import create_app

    application = create_app()
    logging.getLogger().addHandler(caplog.handler)  # create_app() resets the log handlers
    with caplog.at_level(logging.WARNING, logger="llamatch.setup"):
        async with application.router.lifespan_context(application):
            assert application.state.setup_code is None
    assert "code d'installation" not in caplog.text


async def test_two_simultaneous_setups_make_one_admin(app, client, db_session):
    second = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    async with second:
        answers = await asyncio.gather(
            client.post("/api/setup", json=ADMIN_SETUP),
            second.post("/api/setup", json={**ADMIN_SETUP, "username": "autre"}),
        )
    assert sorted(r.status_code for r in answers) == [201, 409]
    assert len(db_session.exec(select(User)).all()) == 1


# --- outgoing address guard (SSRF) --------------------------------------------------------


@pytest.mark.parametrize(
    "address",
    [
        "169.254.169.254",
        "169.254.1.1",
        "fd00:ec2::254",
        "100.100.100.200",
        "0.0.0.0",
        "::",
        "::ffff:169.254.169.254",
        "224.0.0.1",
        "fe80::1",
        "240.0.0.1",
    ],
)
def test_always_forbidden_addresses(address):
    assert net_guard.reason_for(ipaddress.ip_address(address), private_blocked=False)


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",
        "::1",
        "10.0.0.5",
        "192.168.1.50",
        "172.16.0.1",
        "100.64.0.1",
        "fc00::1",
        "::ffff:127.0.0.1",
    ],
)
def test_internal_addresses_depend_on_the_setting(address):
    ip = ipaddress.ip_address(address)
    assert net_guard.reason_for(ip, private_blocked=False) is None
    assert net_guard.reason_for(ip, private_blocked=True)


def test_public_addresses_are_allowed():
    for address in ("1.1.1.1", "2606:4700:4700::1111", "104.18.0.1"):
        assert net_guard.reason_for(ipaddress.ip_address(address), private_blocked=True) is None


def test_localhost_names_depend_on_the_setting():
    assert net_guard.host_problem("localhost", private_blocked=False) is None
    assert net_guard.host_problem("LOCALHOST.", private_blocked=True)
    assert net_guard.host_problem("app.localhost", private_blocked=True)
    assert net_guard.host_problem("api.openai.com", private_blocked=True) is None


async def test_metadata_address_refused_when_saved(admin_client):
    for url, body in (
        ("/api/admin/providers", {"name": "x", "base_url": "http://169.254.169.254/latest"}),
        ("/api/admin/mcp", {"name": "x", "url": "http://[fd00:ec2::254]/mcp"}),
    ):
        response = await admin_client.post(url, json=body)
        assert response.status_code == 422
        assert "Adresse interdite" in response.text
    response = await admin_client.put(
        "/api/admin/tts",
        json={"enabled": True, "base_url": "http://169.254.169.254/v1", "model": "m", "voice": "v"},
    )
    assert response.status_code == 422
    response = await admin_client.put(
        "/api/admin/transcription",
        json={"engine": "api", "api_base_url": "http://169.254.169.254/v1"},
    )
    assert response.status_code == 422


async def test_local_servers_allowed_by_default_refused_when_blocked(monkeypatch, admin_client):
    body = {"name": "local", "base_url": "http://127.0.0.1:10000/v1"}
    assert (await admin_client.post("/api/admin/providers", json=body)).status_code == 201
    block_private(monkeypatch)
    body = {"name": "local2", "base_url": "http://localhost:10000/v1"}
    response = await admin_client.post("/api/admin/providers", json=body)
    assert response.status_code == 422
    assert "LLAMATCH_BLOCK_PRIVATE_URLS" in response.text


async def test_a_name_resolving_to_a_forbidden_address_is_refused_at_connection(
    app, monkeypatch, admin_client
):
    """The name looks harmless when saved; the connection checks what it resolves to."""
    fake_dns(monkeypatch, {"innocent.example": ["93.184.216.34", "169.254.169.254"]})
    app.state.model_catalog.transport = None  # the real (guarded) transport
    created = await admin_client.post(
        "/api/admin/providers", json={"name": "x", "base_url": "http://innocent.example/v1"}
    )
    assert created.status_code == 201
    report = (await admin_client.post(f"/api/admin/providers/{created.json()['id']}/test")).json()
    assert report["ok"] is False
    assert "Adresse interdite" in report["error"]
    assert "169.254.169.254" in report["error"]


async def test_guarded_transport_never_connects_to_a_forbidden_address(monkeypatch):
    fake_dns(monkeypatch, {"meta.example": ["169.254.169.254"]})
    async with httpx.AsyncClient(transport=net_guard.GuardedTransport()) as http:
        with pytest.raises(net_guard.BlockedAddressError):
            await http.get("http://meta.example/latest/meta-data/")
        with pytest.raises(net_guard.BlockedAddressError):
            await http.get("http://[::ffff:169.254.169.254]/")


async def test_unknown_names_are_left_to_the_connection(monkeypatch):
    fake_dns(monkeypatch, {})
    assert await net_guard.resolved_problem("nowhere.example", 80) is None


async def test_mcp_connections_are_guarded(monkeypatch, admin_client):
    from llamatch import mcp_client

    block_private(monkeypatch)
    for transport in (mcp_client.STREAMABLE_HTTP, mcp_client.SSE):
        with pytest.raises(mcp_client.McpError) as found:
            await mcp_client.detect("http://127.0.0.1:9/mcp", {}, transport, timeout=2)
        assert "Adresse interdite" in str(found.value)


async def test_transcription_and_speech_clients_are_guarded(monkeypatch):
    from llamatch.llm.openai_compat import OpenAICompatClient, ProviderError
    from llamatch.transcription import TranscriptionError
    from llamatch.transcription.api import ApiWhisper

    fake_dns(monkeypatch, {"meta.example": ["169.254.169.254"]})
    transcriber = ApiWhisper("http://meta.example/v1", None, "whisper-1")
    with pytest.raises(TranscriptionError) as found:
        await transcriber.transcribe(b"RIFF", "a.wav", None)
    assert "Adresse interdite" in found.value.message
    async with OpenAICompatClient("http://meta.example/v1") as speech:
        with pytest.raises(ProviderError) as refused:
            await speech.speech("tts-1", "alloy", "Bonjour")
    assert "Adresse interdite" in refused.value.message


# --- a saved secret is never sent to another server ---------------------------------------


async def test_provider_key_must_be_typed_again_for_another_server(app, admin_client):
    created = (
        await admin_client.post(
            "/api/admin/providers",
            json={"name": "cloud", "base_url": "https://api.example.com/v1", "api_key": "sk-old-1"},
        )
    ).json()
    url = f"/api/admin/providers/{created['id']}"
    moved = await admin_client.patch(url, json={"base_url": "https://attaquant.example/v1"})
    assert moved.status_code == 422
    assert "saisis à nouveau la clé" in moved.json()["detail"]
    assert (await admin_client.get(url)).json()["base_url"] == "https://api.example.com/v1"
    # Another port is another server too.
    port = await admin_client.patch(url, json={"base_url": "https://api.example.com:8443/v1"})
    assert port.status_code == 422
    # Same server, other path: the key stays.
    same = await admin_client.patch(url, json={"base_url": "https://API.example.com:443/v2"})
    assert same.status_code == 200 and same.json()["api_key_last4"] == "ld-1"
    # With a new key (or removing it), any address is fine.
    renewed = await admin_client.patch(
        url, json={"base_url": "https://autre.example/v1", "api_key": "sk-new-2"}
    )
    assert renewed.status_code == 200 and renewed.json()["api_key_last4"] == "ew-2"
    removed = await admin_client.patch(
        url, json={"base_url": "https://encore.example/v1", "api_key": None}
    )
    assert removed.status_code == 200 and removed.json()["has_api_key"] is False


async def test_provider_without_key_can_move_freely(admin_client):
    created = (
        await admin_client.post(
            "/api/admin/providers", json={"name": "local", "base_url": "http://localhost:8080/v1"}
        )
    ).json()
    moved = await admin_client.patch(
        f"/api/admin/providers/{created['id']}", json={"base_url": "http://localhost:10000/v1"}
    )
    assert moved.status_code == 200


async def test_speech_and_transcription_keys_follow_the_same_rule(admin_client):
    tts = {"enabled": True, "base_url": "https://voix.example/v1", "model": "m", "voice": "v"}
    assert (
        await admin_client.put("/api/admin/tts", json={**tts, "api_key": "sk-v-1"})
    ).status_code == 200
    moved = await admin_client.put(
        "/api/admin/tts", json={**tts, "base_url": "https://x.example/v1"}
    )
    assert moved.status_code == 422
    assert (await admin_client.put("/api/admin/tts", json=tts)).status_code == 200  # same server
    assert (await admin_client.get("/api/admin/tts")).json()["api_key_last4"] == "-v-1"

    stt = {"engine": "api", "api_base_url": "https://stt.example/v1"}
    put = admin_client.put
    assert (
        await put("/api/admin/transcription", json={**stt, "api_key": "sk-t-1"})
    ).status_code == 200
    moved = await put(
        "/api/admin/transcription", json={**stt, "api_base_url": "https://y.example/v1"}
    )
    assert moved.status_code == 422
    assert "saisis à nouveau la clé" in moved.json()["detail"]
    off = await put("/api/admin/transcription", json={"engine": "off", "api_base_url": ""})
    assert off.status_code == 200  # no address: nothing is sent anywhere


async def test_mcp_headers_must_be_typed_again_for_another_server(admin_client):
    created = (
        await admin_client.post(
            "/api/admin/mcp",
            json={"name": "outils", "url": "https://mcp.example/mcp", "headers": {"X-Key": "abc"}},
        )
    ).json()
    url = f"/api/admin/mcp/{created['id']}"
    moved = await admin_client.put(url, json={"name": "outils", "url": "https://autre.example/mcp"})
    assert moved.status_code == 422
    assert "saisis à nouveau les en-têtes" in moved.json()["detail"]
    same = await admin_client.put(url, json={"name": "outils", "url": "https://mcp.example/v2/mcp"})
    assert same.status_code == 200 and same.json()["header_names"] == ["X-Key"]
    renewed = await admin_client.put(
        url, json={"name": "outils", "url": "https://autre.example/mcp", "headers": {"X-Key": "d"}}
    )
    assert renewed.status_code == 200
