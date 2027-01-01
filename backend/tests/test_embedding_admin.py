"""Administration > Embeddings: models added by an administrator, and embeddings servers."""

import asyncio
import hashlib

import httpx
import pytest

from llamatch import embedding_models
from llamatch.embedding_models import CatalogModel, added_dir, catalog
from llamatch.embeddings import SCALES, similarity_scale
from tests.test_chat import add_provider
from tests.test_document_index import FakeTextEmbedding, by_provider, index_with, local_e5
from tests.test_workspace_documents import read, send_file, workspace_of

__all__ = ["local_e5"]

URL = "/api/admin/embeddings"
FILES = {"config.json": b'{"hidden_size": 2}', "onnx/model.onnx": b"weights" * 100}


def model(name: str, files: dict[str, bytes] = FILES) -> CatalogModel:
    return CatalogModel(
        name=name,
        repo=f"someone/{name}",
        revision="abc123",
        languages="multi",
        license="MIT",
        pooling="MEAN",
        files={path: (len(d), hashlib.sha256(d).hexdigest()) for path, d in files.items()},
    )


class Hub(httpx.AsyncBaseTransport):
    """Hugging Face in memory (rule 5): large files are sent to another address."""

    def __init__(self) -> None:
        self.files = dict(FILES)
        self.elsewhere = "https://cdn.hf.co"
        self.asked: list[str] = []
        self.gate: asyncio.Event | None = None

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(str(request.url))
        path = request.url.path.split("/abc123/")[-1]
        if path.endswith(".onnx") and request.url.host == "huggingface.co":
            return httpx.Response(302, headers={"location": f"{self.elsewhere}/abc123/{path}"})
        if self.gate is not None:
            await self.gate.wait()
        return httpx.Response(200, content=self.files[path])


@pytest.fixture
def hub(app, monkeypatch) -> Hub:
    models = {m.name: m for m in (model("grand-modele"), model("autre-modele"))}
    monkeypatch.setattr(embedding_models, "catalog", lambda: models)
    monkeypatch.setattr("llamatch.api.embeddings.catalog", lambda: models)
    monkeypatch.setattr(embedding_models, "can_run", lambda: True)
    monkeypatch.setattr("llamatch.api.embeddings.can_run", lambda: True)
    app.state.embedding_downloads.transport = Hub()
    return app.state.embedding_downloads.transport


async def finished(app, name: str = "grand-modele") -> None:
    item = app.state.embedding_downloads.items.get(name)
    if item is not None:
        await item.task


async def row(client, name: str = "grand-modele") -> dict:
    models = (await client.get(URL)).json()["models"]
    return next(m for m in models if m["name"] == name)


def test_the_real_list_is_sound():
    """Fixed revisions, digests, and a similarity scale for each model."""
    for name, item in catalog().items():
        assert len(item.revision) == 40 and item.pooling in ("MEAN", "CLS")
        assert {"config.json", "tokenizer.json", "onnx/model.onnx"} <= set(item.files)
        assert all(size > 0 and len(digest) == 64 for size, digest in item.files.values())
        assert similarity_scale(name) in [scale for _, scale in SCALES]
        assert "/" not in name and not name.startswith(".")


async def test_only_administrators(user_client, hub):
    assert (await user_client.get(URL)).status_code == 403
    download = f"{URL}/models/grand-modele/download"
    assert (await user_client.post(download)).status_code == 403
    assert (await user_client.delete(download)).status_code == 403
    assert (await user_client.delete(f"{URL}/models/grand-modele")).status_code == 403
    server = {"name": "S", "base_url": "http://fake-llm/v1", "model": "fake-embed"}
    assert (await user_client.post(f"{URL}/servers", json=server)).status_code == 403
    assert (await user_client.patch(f"{URL}/servers/1", json=server)).status_code == 403
    assert (await user_client.delete(f"{URL}/servers/1")).status_code == 403
    assert hub.asked == []


async def test_nothing_is_downloaded_without_a_click(app, admin_client, hub):
    assert (await row(admin_client))["installed"] is False
    assert hub.asked == [] and not added_dir().exists()


async def test_a_model_is_downloaded_then_used(app, admin_client, user_client, hub, local_e5):
    assert (await admin_client.post(f"{URL}/models/grand-modele/download")).status_code == 202
    await finished(app)
    found = await row(admin_client)
    assert found["installed"] and not found["included"] and found["error"] is None
    folder = added_dir() / "grand-modele"
    assert (folder / "onnx/model.onnx").read_bytes() == FILES["onnx/model.onnx"]
    assert hub.asked[0] == "https://huggingface.co/someone/grand-modele/resolve/abc123/config.json"

    # Offered to everyone; the model of the image stays the default.
    workspace = await workspace_of(user_client)
    settings = (await user_client.get(f"/api/workspaces/{workspace}/documents/settings")).json()
    assert settings["local_model"] == "multilingual-e5-small" and settings["model"] is None
    assert settings["local_models"] == ["grand-modele"]
    chosen = by_provider(0, engine="local", model="grand-modele")
    assert (await index_with(user_client, workspace, chosen)).status_code == 200
    FakeTextEmbedding.asked = []
    document = await read(app, user_client, await send_file(user_client, workspace, b"Un", "a.txt"))
    assert (document["status"], document["passages"]) == ("done", 1)
    assert FakeTextEmbedding.asked == ["Un"]  # without the words E5 expects

    # In use: not removed. Then removed.
    refused = await admin_client.delete(f"{URL}/models/grand-modele")
    assert refused.status_code == 409 and "1 workspace" in refused.json()["detail"]
    back = by_provider(0, engine="local", model="multilingual-e5-small")
    assert (await index_with(user_client, workspace, back)).json()["model"] is None
    await app.state.documents.idle()
    assert (await admin_client.delete(f"{URL}/models/grand-modele")).status_code == 204
    assert not folder.exists() and list(added_dir().iterdir()) == []


async def test_a_model_that_is_not_installed_is_refused(user_client, hub, local_e5):
    workspace = await workspace_of(user_client)
    for name in ("grand-modele", "../../etc"):
        response = await index_with(
            user_client, workspace, by_provider(0, engine="local", model=name)
        )
        assert response.status_code == 422


@pytest.mark.parametrize("name", ["inconnu", "..", "%2e%2e%2f%2e%2e"])
async def test_only_the_models_of_the_list(admin_client, hub, name):
    response = await admin_client.post(f"{URL}/models/{name}/download")
    assert response.status_code in (404, 405, 422)
    assert hub.asked == []


async def test_a_changed_file_is_thrown_away(app, admin_client, hub):
    for content in (b"weightz" * 100, b"weights" * 101, b"weights"):
        hub.files["onnx/model.onnx"] = content
        await admin_client.post(f"{URL}/models/grand-modele/download")
        await finished(app)
        found = await row(admin_client)
        assert not found["installed"] and "pas celui attendu" in found["error"]
        assert list(added_dir().iterdir()) == []


async def test_a_redirect_elsewhere_is_refused(app, admin_client, hub):
    for address in ("https://exemple.fr", "http://cdn.hf.co", "https://pirate-hf.co"):
        hub.elsewhere = address
        await admin_client.post(f"{URL}/models/grand-modele/download")
        await finished(app)
        assert (await row(admin_client))["error"]
        assert not any(url.startswith(address) for url in hub.asked)


async def test_one_at_a_time_and_stopped(app, admin_client, hub):
    hub.gate = asyncio.Event()
    await admin_client.post(f"{URL}/models/grand-modele/download")
    assert (await row(admin_client))["downloading"]
    other = await admin_client.post(f"{URL}/models/autre-modele/download")
    assert other.status_code == 422
    assert (await admin_client.delete(f"{URL}/models/grand-modele/download")).status_code == 204
    found = await row(admin_client)
    assert not found["downloading"] and not found["installed"] and found["error"] is None
    assert list(added_dir().iterdir()) == []


async def test_not_enough_room(admin_client, hub, monkeypatch):
    monkeypatch.setattr(embedding_models, "SPARE_SPACE", 10**18)
    response = await admin_client.post(f"{URL}/models/grand-modele/download")
    assert response.status_code == 422 and "place" in response.json()["detail"]
    assert hub.asked == []


async def test_what_an_interrupted_download_left_is_removed(app):
    left = added_dir() / ".partial-grand-modele"
    left.mkdir(parents=True)
    app.state.embedding_downloads.clean()
    assert not left.exists()


# --- servers --------------------------------------------------------------------------------


@pytest.fixture
async def server(app, admin_client) -> dict:
    add_provider(app)  # the fake LLM answers at this address
    response = await admin_client.post(
        f"{URL}/servers",
        json={
            "name": "Mon serveur",
            "base_url": "http://fake-llm/v1",
            "model": "fake-embed",
            "api_key": "cle-secrete-1234",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_a_server_is_used_by_a_workspace(app, admin_client, user_client, server):
    assert server["api_key_last4"] == "1234"
    page = await admin_client.get(URL)
    assert "cle-secrete" not in page.text and "encrypted" not in page.text
    # Never among the models one can talk to.
    models = (await user_client.get("/api/models")).json()
    assert "Mon serveur" not in {m["provider_name"] for m in models}

    workspace = await workspace_of(user_client)
    settings = await user_client.get(f"/api/workspaces/{workspace}/documents/settings")
    choice = {"id": server["id"], "name": "Mon serveur", "model": "fake-embed"}
    assert settings.json()["servers"] == [choice]  # not its address
    chosen = by_provider(0, engine="api", provider_id=None, model=None, server_id=server["id"])
    saved = await index_with(user_client, workspace, chosen)
    assert saved.status_code == 200, saved.text
    text = b"Le loyer est de 640 euros."
    document = await read(app, user_client, await send_file(user_client, workspace, text, "a.txt"))
    assert (document["status"], document["passages"]) == ("done", 1)
    found = await user_client.post(
        f"/api/workspaces/{workspace}/documents/search", json={"question": "Le loyer ?"}
    )
    assert found.json()[0]["name"] == "a.txt"
    assert (await admin_client.delete(f"{URL}/servers/{server['id']}")).status_code == 409


async def test_a_server_that_does_not_work_is_not_saved(app, admin_client, server):
    bad = {"name": "Autre", "base_url": "http://fake-llm/v1", "model": "erreur-404"}
    before = (await admin_client.get(URL)).json()["servers"]
    unreachable = {**bad, "base_url": "http://nulle-part/v1", "model": "x"}
    response = await admin_client.post(f"{URL}/servers", json=unreachable)
    assert response.status_code == 422 and response.json()["detail"]
    refused = await admin_client.post(f"{URL}/servers", json={**bad, "base_url": "ftp://x"})
    assert refused.status_code == 422
    twice = await admin_client.post(f"{URL}/servers", json={**bad, "name": "MON SERVEUR"})
    assert twice.status_code == 409
    assert (await admin_client.get(URL)).json()["servers"] == before


async def test_a_server_is_changed_then_removed(admin_client, server):
    url = f"{URL}/servers/{server['id']}"
    same = {"name": "Renommé", "base_url": "http://fake-llm/v1"}
    changed = (await admin_client.patch(url, json=same)).json()
    assert changed["name"] == "Renommé" and changed["api_key_last4"] == "1234"
    # The saved key never goes to another server.
    moved = await admin_client.patch(url, json={**same, "base_url": "http://ailleurs/v1"})
    assert moved.status_code == 422
    assert (await admin_client.patch(url, json={**same, "api_key": ""})).json()[
        "api_key_last4"
    ] is None
    assert (await admin_client.delete(url)).status_code == 204
    assert (await admin_client.patch(url, json=same)).status_code == 404
