import re
import stat

import pytest
from sqlmodel import Session, select

from llamatch.crypto import KEY_FILENAME, SecretBox, SecretDecryptionError, load_or_create_key
from llamatch.main import create_app
from llamatch.models import AuditLog, Provider

KEY = "sk-test-secret-key-1234"
URL = "/api/admin/providers"
NEW = {"name": "Test", "base_url": "http://localhost:9999/v1", "api_key": KEY}


def stored(app) -> list[Provider]:
    with Session(app.state.engine) as s:
        return list(s.exec(select(Provider)).all())


async def create(admin_client, **overrides) -> dict:
    response = await admin_client.post(URL, json={**NEW, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


# --- CRUD ----------------------------------------------------------------------


async def test_create_and_read(admin_client):
    created = await create(admin_client)
    assert created["name"] == "Test"
    assert created["type"] == "openai_compatible"
    assert created["base_url"] == "http://localhost:9999/v1"
    assert created["enabled"] is True
    assert created["has_api_key"] is True
    assert created["api_key_last4"] == "1234"
    assert "api_key" not in created and "api_key_encrypted" not in created

    listed = (await admin_client.get(URL)).json()
    assert [p["id"] for p in listed] == [created["id"]]
    one = (await admin_client.get(f"{URL}/{created['id']}")).json()
    assert one == created


async def test_provider_without_key(admin_client):
    created = await create(admin_client, api_key=None, base_url="http://localhost:10000/v1/")
    assert created["has_api_key"] is False
    assert created["api_key_last4"] is None
    assert created["base_url"] == "http://localhost:10000/v1"  # trailing slash removed


async def test_update_fields_and_key(app, admin_client):
    created = await create(admin_client)
    url = f"{URL}/{created['id']}"

    renamed = (await admin_client.patch(url, json={"name": "Qwen", "enabled": False})).json()
    assert renamed["name"] == "Qwen"
    assert renamed["enabled"] is False
    assert renamed["has_api_key"] is True  # api_key omitted: unchanged

    new_key = (await admin_client.patch(url, json={"api_key": "sk-other-9876"})).json()
    assert new_key["api_key_last4"] == "9876"
    (provider,) = stored(app)
    assert app.state.secret_box.decrypt(provider.api_key_encrypted) == "sk-other-9876"

    removed = (await admin_client.patch(url, json={"api_key": None})).json()
    assert removed["has_api_key"] is False
    assert stored(app)[0].api_key_encrypted is None


async def test_delete(app, admin_client):
    created = await create(admin_client)
    assert (await admin_client.delete(f"{URL}/{created['id']}")).status_code == 204
    assert stored(app) == []
    assert (await admin_client.get(f"{URL}/{created['id']}")).status_code == 404


async def test_unknown_provider_returns_404(admin_client):
    assert (await admin_client.get(f"{URL}/999")).status_code == 404
    assert (await admin_client.patch(f"{URL}/999", json={})).status_code == 404
    assert (await admin_client.delete(f"{URL}/999")).status_code == 404


@pytest.mark.parametrize(
    "base_url",
    ["localhost:9999", "ftp://example.com", "http://", "not an url", "", "javascript:alert(1)"],
)
async def test_base_url_must_be_http(admin_client, base_url):
    response = await admin_client.post(URL, json={**NEW, "base_url": base_url})
    assert response.status_code == 422
    assert "URL http(s)" in response.text


async def test_https_url_is_accepted(admin_client):
    created = await create(admin_client, base_url="https://api.example.com/v1")
    assert created["base_url"] == "https://api.example.com/v1"


async def test_name_is_required(admin_client):
    assert (await admin_client.post(URL, json={**NEW, "name": "  "})).status_code == 422


async def test_known_types_only(admin_client):
    """Step 9 refused "anthropic"; since step 30 the three known types are accepted."""
    for number, kind in enumerate(("openai_compatible", "anthropic", "google")):
        body = {**NEW, "name": f"Fournisseur {number}", "type": kind}
        response = await admin_client.post(URL, json=body)
        assert response.status_code == 201, response.text
        assert response.json()["type"] == kind
    assert (await admin_client.post(URL, json={**NEW, "type": "mistral"})).status_code == 422


# --- encryption ------------------------------------------------------------------


async def test_key_is_encrypted_in_database(app, admin_client):
    await create(admin_client)
    (provider,) = stored(app)
    assert provider.api_key_encrypted != KEY
    assert KEY not in provider.api_key_encrypted
    assert app.state.secret_box.decrypt(provider.api_key_encrypted) == KEY


async def test_key_never_written_to_audit_log(app, admin_client):
    created = await create(admin_client)
    await admin_client.patch(f"{URL}/{created['id']}", json={"api_key": "sk-new-key-5555"})
    with Session(app.state.engine) as s:
        entries = s.exec(select(AuditLog)).all()
    assert [e.action for e in entries][-2:] == ["provider.created", "provider.updated"]
    for entry in entries:
        assert KEY not in (entry.details or "")
        assert "sk-new-key-5555" not in (entry.details or "")


async def test_no_api_response_ever_contains_the_key(admin_client):
    """Calls every GET route of the API (as an administrator) after creating a provider."""
    created = await create(admin_client)
    await admin_client.patch(f"{URL}/{created['id']}", json={"name": "Renamed"})
    paths = [path for path, ops in create_app().openapi()["paths"].items() if "get" in ops]
    assert URL in paths
    for path in paths:
        url = re.sub(r"\{[^}]+\}", str(created["id"]), path)
        response = await admin_client.get(url)
        assert KEY not in response.text, f"GET {path} leaks the API key"
        assert KEY[:-4] not in response.text


def test_secret_key_file_is_created_with_permissions_600(app, data_dir):
    path = data_dir / KEY_FILENAME
    assert path.is_file()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


def test_secret_key_is_reused_and_permissions_fixed(tmp_path):
    first = load_or_create_key(tmp_path)
    (tmp_path / KEY_FILENAME).chmod(0o644)
    assert load_or_create_key(tmp_path) == first
    assert stat.S_IMODE((tmp_path / KEY_FILENAME).stat().st_mode) == 0o600


def test_decryption_with_another_key_fails(tmp_path):
    first_dir, other_dir = tmp_path / "a", tmp_path / "b"
    first_dir.mkdir()
    other_dir.mkdir()
    token = SecretBox(load_or_create_key(first_dir)).encrypt(KEY)
    other = SecretBox(load_or_create_key(other_dir))
    with pytest.raises(SecretDecryptionError):
        other.decrypt(token)


# --- access --------------------------------------------------------------------


async def test_simple_user_gets_403_on_every_provider_route(user_client):
    for method, url in [
        ("GET", URL),
        ("POST", URL),
        ("GET", f"{URL}/1"),
        ("PATCH", f"{URL}/1"),
        ("DELETE", f"{URL}/1"),
    ]:
        response = await user_client.request(method, url, json=NEW)
        assert response.status_code == 403, f"{method} {url}"


async def test_two_providers_cannot_share_a_name(admin_client):
    await create(admin_client, name="Qwen 35B")
    for name in ("Qwen 35B", "qwen 35b", "  QWEN 35B  "):
        response = await admin_client.post(URL, json={**NEW, "name": name})
        assert response.status_code == 409, name
        assert response.json()["detail"] == "Un fournisseur porte déjà ce nom."
    assert len((await admin_client.get(URL)).json()) == 1


async def test_renaming_to_an_existing_name_is_refused(admin_client):
    await create(admin_client, name="Qwen 35B")
    other = await create(admin_client, name="Faux LLM")
    url = f"{URL}/{other['id']}"
    response = await admin_client.patch(url, json={"name": "QWEN 35b"})
    assert response.status_code == 409
    # Keeping its own name (or changing only its case) is allowed.
    assert (await admin_client.patch(url, json={"name": "faux llm"})).status_code == 200
