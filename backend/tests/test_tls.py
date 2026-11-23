"""Step 31 (corrected): HTTPS in production — self-signed certificate created at first start
(in the data folder), own certificate, reverse proxy (trusted addresses), single host name."""

import ipaddress
import stat

import pytest
from cryptography import x509
from httpx import ASGITransport, AsyncClient

from llamatch import tls
from llamatch.config import Settings, get_settings
from tests.conftest import TEST_PASSWORD, create_account


def names_of(cert_file) -> set[str]:
    certificate = x509.load_pem_x509_certificate(cert_file.read_bytes())
    alternatives = certificate.extensions.get_extension_for_class(x509.SubjectAlternativeName)
    dns = alternatives.value.get_values_for_type(x509.DNSName)
    ips = [str(i) for i in alternatives.value.get_values_for_type(x509.IPAddress)]
    return set(dns) | set(ips)


def settings(data_dir, **values) -> Settings:
    return Settings(data_dir=data_dir, https=True, **values)


def test_names_this_machine_by_default(monkeypatch):
    monkeypatch.setattr(tls.socket, "gethostname", lambda: "Poste")
    monkeypatch.setattr(tls, "local_addresses", lambda: ["192.168.1.20"])
    names = tls.names_for(Settings(host="127.0.0.1"))
    assert names == ["localhost", "127.0.0.1", "::1", "poste", "poste.local"]
    # Listening on the local network: its address too, and the extra names.
    names = tls.names_for(Settings(host="0.0.0.0", tls_hosts=" llamatch.home , 10.0.0.5 "))
    assert names[-3:] == ["192.168.1.20", "llamatch.home", "10.0.0.5"]


def test_a_self_signed_certificate_is_created_once(data_dir, monkeypatch):
    monkeypatch.setattr(tls.socket, "gethostname", lambda: "poste")
    first = tls.ensure_certificate(settings(data_dir))
    assert first.self_signed and first.cert_file == data_dir / "tls" / "cert.pem"
    assert names_of(first.cert_file) == {"localhost", "127.0.0.1", "::1", "poste", "poste.local"}
    assert stat.S_IMODE(first.key_file.stat().st_mode) == 0o600
    assert stat.S_IMODE((data_dir / "tls").stat().st_mode) == 0o700
    certificate = x509.load_pem_x509_certificate(first.cert_file.read_bytes())
    assert certificate.issuer == certificate.subject  # self-signed
    assert (certificate.not_valid_after_utc - certificate.not_valid_before_utc).days >= 824
    content = first.cert_file.read_bytes()
    again = tls.ensure_certificate(settings(data_dir))
    assert again.cert_file.read_bytes() == content  # kept: no new browser warning


def test_a_new_certificate_when_the_names_change(data_dir, monkeypatch):
    monkeypatch.setattr(tls.socket, "gethostname", lambda: "poste")
    first = tls.ensure_certificate(settings(data_dir)).cert_file.read_bytes()
    second = tls.ensure_certificate(settings(data_dir, tls_hosts="llamatch.home"))
    assert second.cert_file.read_bytes() != first
    assert "llamatch.home" in names_of(second.cert_file)


def test_your_own_certificate(data_dir, tmp_path):
    cert_pem, key_pem = tls.self_signed(["llamatch.example"])
    (tmp_path / "own.crt").write_bytes(cert_pem)
    (tmp_path / "own.key").write_bytes(key_pem)
    chosen = tls.ensure_certificate(
        settings(
            data_dir,
            tls_cert_file=str(tmp_path / "own.crt"),
            tls_key_file=str(tmp_path / "own.key"),
        )
    )
    assert chosen == tls.Certificate(tmp_path / "own.crt", tmp_path / "own.key", self_signed=False)
    assert not (data_dir / "tls").exists()  # nothing created
    for missing in (
        {"tls_cert_file": str(tmp_path / "absent.crt"), "tls_key_file": str(tmp_path / "own.key")},
        {"tls_cert_file": str(tmp_path / "own.crt")},
    ):
        with pytest.raises(tls.TLSError, match="Certificat HTTPS introuvable"):
            tls.ensure_certificate(settings(data_dir, **missing))


def test_the_server_starts_in_https_or_not(data_dir, monkeypatch):
    import llamatch.__main__ as entry

    started = {}
    monkeypatch.setattr(entry.uvicorn, "run", lambda app, **options: started.update(options))
    monkeypatch.setenv("LLAMATCH_HTTPS", "true")
    get_settings.cache_clear()
    entry.main()
    assert started["ssl_certfile"].endswith("tls/cert.pem")
    assert started["ssl_keyfile"].endswith("tls/key.pem")
    assert started["proxy_headers"] is False  # X-Forwarded-* read by the app only

    started.clear()
    monkeypatch.setenv("LLAMATCH_HTTPS", "false")
    get_settings.cache_clear()
    entry.main()
    assert "ssl_certfile" not in started

    monkeypatch.setenv("LLAMATCH_HTTPS", "true")
    monkeypatch.setenv("LLAMATCH_TLS_CERT_FILE", "/nulle/part.crt")
    get_settings.cache_clear()
    with pytest.raises(SystemExit, match="Certificat HTTPS introuvable"):
        entry.main()


async def sessions_ip(trusted: str, monkeypatch, username: str) -> str:
    """Logs in through a client at 127.0.0.1 that claims to relay 203.0.113.7."""
    from llamatch.main import create_app

    monkeypatch.setenv("LLAMATCH_TRUSTED_PROXIES", trusted)
    get_settings.cache_clear()
    app = create_app()
    async with app.router.lifespan_context(app):
        create_account(app, username, "admin")
        transport = ASGITransport(app=app, client=("127.0.0.1", 40000))
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = {"X-Forwarded-For": "203.0.113.7"}
            login = await client.post(
                "/api/auth/login",
                json={"username": username, "password": TEST_PASSWORD},
                headers=headers,
            )
            assert login.status_code == 200, login.text
            return (await client.get("/api/auth/sessions", headers=headers)).json()[0]["ip"]


async def test_relayed_address_only_from_trusted_proxies(data_dir, monkeypatch):
    assert await sessions_ip("127.0.0.1,::1", monkeypatch, "ada") == "203.0.113.7"
    # The request does not come from a trusted address: its header is ignored.
    assert await sessions_ip("10.9.9.9", monkeypatch, "bea") == "127.0.0.1"


async def test_pages_move_to_a_single_host_name(tmp_path, monkeypatch, data_dir):
    from llamatch.main import create_app

    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html><title>Llamatch</title>")
    monkeypatch.setenv("LLAMATCH_STATIC_DIR", str(static))
    get_settings.cache_clear()
    app = create_app()
    async with app.router.lifespan_context(app):
        for base in ("https://127.0.0.1:3000", "https://[::1]:3000"):
            async with AsyncClient(transport=ASGITransport(app=app), base_url=base) as client:
                page = await client.get("/c/12?x=1")
                assert page.status_code == 307
                assert page.headers["location"] == "https://localhost:3000/c/12?x=1"
                assert (await client.get("/api/health")).status_code == 200  # API untouched
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="https://localhost:3000"
        ) as client:
            assert (await client.get("/c/12")).status_code == 200


def test_settings_are_safe_by_default():
    defaults = Settings()
    assert defaults.host == "127.0.0.1"  # this machine only
    assert defaults.trusted_proxies == "127.0.0.1,::1"
    assert ipaddress.ip_address("::1")
