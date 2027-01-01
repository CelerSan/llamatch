"""Step 45: passages of the documents, their embeddings and where they are kept."""

import json
import sys
import types

import pytest

from llamatch import vector_store
from llamatch.embeddings import _models, prefixes
from llamatch.models import Document
from tests.test_chat import add_provider
from tests.test_documents import make_pdf
from tests.test_workspace_documents import read, send_file, workspace_of

LONG = "\n\n".join(
    f"Paragraphe {n} : le lama numéro {n} marche dans la montagne." for n in range(60)
)


def by_provider(pid: int, **changes) -> dict:
    return {
        "engine": "provider",
        "provider_id": pid,
        "model": "fake-embed",
        "chunk_size": 400,
        "chunk_overlap": 50,
        **changes,
    }


async def index_with(client, workspace: str, settings: dict):
    return await client.put(f"/api/workspaces/{workspace}/documents/settings", json=settings)


@pytest.fixture
async def indexed(app, user_client):
    """alice's workspace, indexed by the fake LLM: (workspace id, provider id)."""
    pid = add_provider(app)
    workspace = await workspace_of(user_client)
    response = await index_with(user_client, workspace, by_provider(pid))
    assert response.status_code == 200, response.text
    return workspace, pid


async def test_nothing_is_indexed_without_a_model(app, user_client):
    workspace = await workspace_of(user_client)
    settings = await user_client.get(f"/api/workspaces/{workspace}/documents/settings")
    assert settings.json() == {
        "engine": "none",
        "provider_id": None,
        "server_id": None,
        "model": None,
        "chunk_size": 1000,
        "chunk_overlap": 150,
        "results": 6,
        "min_score": 0.25,
        "use": "auto",
        "local_model": None,
        "local_models": [],
        "servers": [],
    }
    document = await read(app, user_client, await send_file(user_client, workspace, b"Un", "a.txt"))
    assert (document["status"], document["passages"]) == ("done", 0)
    assert not vector_store.vectors_dir().exists()


async def test_a_document_is_cut_and_embedded(app, user_client, indexed):
    workspace, _ = indexed
    response = await send_file(user_client, workspace, LONG.encode(), "lamas.txt")
    document = await read(app, user_client, response)
    assert document["status"] == "done", document["error"]
    assert document["passages"] == document["indexed"] > 5
    stored = vector_store.document_passages(document["id"])
    assert len(stored) == document["passages"]
    assert [p.position for p in stored] == list(range(len(stored)))
    assert all(len(p.text) <= 400 for p in stored)
    assert stored[0].text.startswith("Paragraphe 0")


async def test_the_page_and_titles_are_kept(app, user_client, indexed):
    workspace, _ = indexed
    pdf = await send_file(user_client, workspace, make_pdf(["Un lama", "Deux lamas"]), "a.pdf")
    stored = vector_store.document_passages((await read(app, user_client, pdf))["id"])
    assert [(p.page, p.text) for p in stored] == [(1, "Un lama"), (2, "Deux lamas")]
    note = await send_file(user_client, workspace, b"# Guide\n\nBonjour", "a.md")
    stored = vector_store.document_passages((await read(app, user_client, note))["id"])
    assert stored[0].heading == "Guide"


async def test_changing_the_cutting_indexes_everything_again(app, user_client, indexed):
    workspace, pid = indexed
    document = await read(
        app, user_client, await send_file(user_client, workspace, LONG.encode(), "lamas.txt")
    )
    url = f"/api/documents/{document['id']}"
    response = await index_with(user_client, workspace, by_provider(pid, chunk_size=1000))
    assert response.status_code == 200
    await app.state.documents.idle()
    after = (await user_client.get(url)).json()
    assert after["status"] == "done"
    assert 0 < after["passages"] < document["passages"]
    assert len(vector_store.document_passages(document["id"])) == after["passages"]
    # Another model: another table, and nothing left in the first.
    await index_with(user_client, workspace, by_provider(pid, model="autre-modele"))
    await app.state.documents.idle()
    assert len(vector_store._table_names(vector_store._database())) == 1
    # Turned off: no passage left.
    await index_with(user_client, workspace, by_provider(pid, engine="none"))
    await app.state.documents.idle()
    assert (await user_client.get(url)).json()["passages"] == 0
    assert vector_store.stored_documents() == set()


async def test_a_model_that_does_not_work_is_refused_at_once(app, user_client, indexed):
    workspace, pid = indexed
    down = add_provider(app, name="Éteint", base_url="http://unreachable/v1")
    settings = f"/api/workspaces/{workspace}/documents/settings"
    before = (await user_client.get(settings)).json()
    for choice, message in [
        (by_provider(down), "répond pas"),
        (by_provider(999), "n'est plus disponible"),
        (by_provider(pid, engine="local"), "pas de modèle d'embeddings local"),
        (by_provider(pid, model=""), "Choisis un modèle"),
        (by_provider(pid, chunk_overlap=300), "chevauchement"),
    ]:
        response = await index_with(user_client, workspace, choice)
        assert response.status_code == 422
        assert message in response.text, response.text
    assert (await user_client.get(settings)).json() == before


async def test_a_server_that_goes_down_then_retry(app, user_client, indexed, monkeypatch):
    from llamatch.llm.openai_compat import OpenAICompatClient, ProviderError

    workspace, _ = indexed

    async def down(*_):
        raise ProviderError("unreachable", "Le serveur ne répond pas.")

    monkeypatch.setattr(OpenAICompatClient, "embeddings", down)
    document = await read(app, user_client, await send_file(user_client, workspace, b"Un", "a.txt"))
    assert (document["status"], document["error"]) == ("error", "Le serveur ne répond pas.")
    # Its text was read all the same.
    url = f"/api/documents/{document['id']}"
    assert (await user_client.get(f"{url}/text")).json()["text"] == "Un"
    monkeypatch.undo()
    document = await read(app, user_client, await user_client.post(f"{url}/retry"))
    assert (document["status"], document["passages"], document["error"]) == ("done", 1, None)


async def test_deleting_removes_the_passages(app, user_client, indexed):
    workspace, _ = indexed
    ids = []
    for name in ("a.txt", "b.txt"):
        response = await send_file(user_client, workspace, name.encode(), name)
        ids.append((await read(app, user_client, response))["id"])
    await user_client.delete(f"/api/documents/{ids[0]}")
    assert vector_store.stored_documents() == {ids[1]}
    await user_client.post("/api/workspaces", json={"name": "Autre"})
    await user_client.delete(f"/api/workspaces/{workspace}?confirm=true")
    assert vector_store.stored_documents() == set()


async def test_documents_from_before_are_indexed_at_the_next_start(app, user_client, db_session):
    """A new image holding a model, or an older version of Llamatch."""
    workspace = await workspace_of(user_client)
    document = await read(app, user_client, await send_file(user_client, workspace, b"Un", "a.txt"))
    assert document["passages"] == 0
    await index_with(user_client, workspace, by_provider(add_provider(app)))
    await app.state.documents.idle()
    row = db_session.get(Document, 1)
    row.index_key = "ancien"
    db_session.add(row)
    db_session.commit()
    worker = app.state.documents
    worker.start(app.state.engine, app.state.secret_box, app.state.model_catalog.transport)
    await worker.idle()
    db_session.refresh(row)
    assert row.index_key != "ancien"


async def test_settings_are_private(app, user_client, other_user_client, indexed):
    workspace, pid = indexed
    settings = f"/api/workspaces/{workspace}/documents/settings"
    assert (await other_user_client.get(settings)).status_code == 404
    response = await other_user_client.put(settings, json=by_provider(pid))
    assert response.status_code == 404
    document = await send_file(user_client, workspace, b"Un", "a.txt")
    response = await other_user_client.post(f"/api/documents/{document.json()['id']}/retry")
    assert response.status_code == 404


class FakeTextEmbedding:
    """In place of fastembed.TextEmbedding (rule 5: never the real model in the tests)."""

    asked: list[str] = []

    @classmethod
    def add_custom_model(cls, **options) -> None:
        cls.options = options

    def __init__(self, **options) -> None:
        assert options["local_files_only"] is True

    def embed(self, texts, batch_size):
        import numpy

        type(self).asked += texts
        for text in texts:
            yield numpy.array([len(text), 1.0]) / numpy.hypot(len(text), 1.0)


@pytest.fixture
def local_e5(data_dir, monkeypatch):
    """An image built with a model (a folder of the right shape), and a fake fastembed."""
    from llamatch.config import get_settings

    folder = get_settings().embeddings_dir / "multilingual-e5-small"
    (folder / "onnx").mkdir(parents=True)
    (folder / "onnx" / "model.onnx").write_bytes(b"x")
    (folder / "config.json").write_text(json.dumps({"hidden_size": 2}))
    kinds = types.SimpleNamespace(ModelSource=dict, PoolingType=types.SimpleNamespace(MEAN="mean"))
    monkeypatch.setitem(
        sys.modules, "fastembed", types.SimpleNamespace(TextEmbedding=FakeTextEmbedding)
    )
    monkeypatch.setitem(sys.modules, "fastembed.common", types.SimpleNamespace())
    monkeypatch.setitem(sys.modules, "fastembed.common.model_description", kinds)
    FakeTextEmbedding.asked = []
    _models.clear()
    yield
    _models.clear()


async def test_the_model_of_the_image_is_used_by_default(app, user_client, local_e5):
    workspace = await workspace_of(user_client)
    settings = await user_client.get(f"/api/workspaces/{workspace}/documents/settings")
    assert settings.json()["engine"] == "local"
    assert settings.json()["local_model"] == "multilingual-e5-small"
    response = await send_file(user_client, workspace, b"# Titre\n\nUn lama", "a.md")
    assert (await read(app, user_client, response))["passages"] == 1
    assert FakeTextEmbedding.asked == ["passage: Titre\n# Titre\n\nUn lama"]
    assert FakeTextEmbedding.options["dim"] == 2


def test_the_words_some_models_expect():
    assert prefixes("intfloat/multilingual-e5-large") == ("passage: ", "query: ")
    assert prefixes("nomic-embed-text-v1.5")[1] == "search_query: "
    assert prefixes("bge-m3") == ("", "")
