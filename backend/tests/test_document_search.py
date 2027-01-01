"""Step 46: finding the right passages."""

import pytest
from sqlmodel import Session

from llamatch import vector_store
from llamatch.document_search import words_of
from llamatch.models import Document
from tests.test_chat import add_provider
from tests.test_document_index import by_provider, index_with
from tests.test_workspace_documents import read, send_file, workspace_of

CONTRACT = "Le contrat de location. Résiliation : le préavis est de 23 jours, par lettre."
GARDEN = "Les courgettes : trois litres d'eau tous les deux jours, le soir."
MEETING = "Réunion du mardi. Le budget Alpaga est fixé à 18 500 euros."


async def ask(client, workspace: str, question: str) -> list[dict]:
    response = await client.post(
        f"/api/workspaces/{workspace}/documents/search", json={"question": question}
    )
    assert response.status_code == 200, response.text
    return response.json()


async def filled(app, client, pid: int, texts: dict[str, str], **settings) -> tuple[str, dict]:
    """A workspace holding these documents: (its id, their ids by name)."""
    workspace = await workspace_of(client)
    response = await index_with(client, workspace, by_provider(pid, **settings))
    assert response.status_code == 200, response.text
    ids = {}
    for name, text in texts.items():
        document = await read(app, client, await send_file(client, workspace, text.encode(), name))
        assert document["status"] == "done", document["error"]
        ids[name] = document["id"]
    return workspace, ids


FILES = {"contrat.txt": CONTRACT, "potager.txt": GARDEN, "reunion.txt": MEETING}


@pytest.mark.parametrize(
    ("question", "name"),
    [
        ("Quel est le préavis de résiliation ?", "contrat.txt"),
        ("RESILIATION preavis", "contrat.txt"),  # neither accents nor capitals
        ("Combien d'eau pour les courgettes ?", "potager.txt"),
        ("budget alpaga", "reunion.txt"),
    ],
)
async def test_the_right_passage_comes_first(app, user_client, question, name):
    workspace, ids = await filled(app, user_client, add_provider(app), FILES)
    found = await ask(user_client, workspace, question)
    assert found[0]["name"] == name
    assert found[0]["document_id"] == ids[name]
    assert found[0]["text"] == FILES[name]
    assert 0 < found[0]["score"] <= 1
    assert [f["score"] for f in found] == sorted((f["score"] for f in found), reverse=True)


async def test_a_rare_word_is_found_whatever_the_vectors_say(app, user_client, monkeypatch):
    """A reference such as "ZX-8841" means nothing to an embedding model."""
    from llamatch.llm.openai_compat import OpenAICompatClient

    async def same_for_all(_self, _model, texts):
        return [[1.0, 0.0] for _ in texts]

    monkeypatch.setattr(OpenAICompatClient, "embeddings", same_for_all)
    texts = {f"{n}.txt": f"Fiche numéro {n} du matériel, référence AB-{n}00." for n in range(50)}
    texts["cible.txt"] = "Fiche du matériel, référence ZX-8841."
    workspace, _ = await filled(app, user_client, add_provider(app), texts)
    assert (await ask(user_client, workspace, "référence ZX-8841 ?"))[0]["name"] == "cible.txt"


async def test_number_of_results_and_lowest_score(app, user_client):
    pid = add_provider(app)
    workspace, _ = await filled(app, user_client, pid, FILES, min_score=0, results=2)
    assert len(await ask(user_client, workspace, "budget Alpaga")) == 2
    document = (await user_client.get(f"/api/workspaces/{workspace}/documents")).json()[0]
    # These two settings do not touch the index.
    await index_with(user_client, workspace, by_provider(pid, min_score=0.5, results=6))
    after = (await user_client.get(f"/api/workspaces/{workspace}/documents")).json()[0]
    assert after == document
    assert [f["name"] for f in await ask(user_client, workspace, "budget Alpaga")] == [
        "reunion.txt"
    ]
    assert await ask(user_client, workspace, "zèbre xylophone") == []


async def test_a_deleted_document_is_never_found_again(app, user_client):
    workspace, ids = await filled(app, user_client, add_provider(app), FILES)
    await user_client.delete(f"/api/documents/{ids['contrat.txt']}")
    found = await ask(user_client, workspace, "préavis de résiliation du contrat")
    assert "contrat.txt" not in [f["name"] for f in found]


async def test_even_if_its_passages_were_left_behind(app, user_client):
    workspace, ids = await filled(app, user_client, add_provider(app), FILES)
    with Session(app.state.engine) as db:
        from sqlmodel import select

        query = select(Document).where(Document.public_id == ids["contrat.txt"])
        db.delete(db.exec(query).one())
        db.commit()
    assert ids["contrat.txt"] in vector_store.stored_documents()
    found = await ask(user_client, workspace, "préavis de résiliation du contrat")
    assert "contrat.txt" not in [f["name"] for f in found]


async def test_never_another_workspace_nor_user(app, user_client, other_user_client):
    pid = add_provider(app)
    workspace, _ = await filled(app, user_client, pid, FILES)
    other = (await user_client.post("/api/workspaces", json={"name": "Autre"})).json()["id"]
    await index_with(user_client, other, by_provider(pid, min_score=0))
    assert await ask(user_client, other, "préavis de résiliation") == []
    theirs, _ = await filled(app, other_user_client, pid, {"moi.txt": GARDEN}, min_score=0)
    found = await ask(other_user_client, theirs, "préavis de résiliation")
    assert {f["name"] for f in found} == {"moi.txt"}
    response = await other_user_client.post(
        f"/api/workspaces/{workspace}/documents/search", json={"question": "préavis"}
    )
    assert response.status_code == 404


async def test_a_server_that_is_down(app, user_client, monkeypatch):
    from llamatch.llm.openai_compat import OpenAICompatClient, ProviderError

    workspace, _ = await filled(app, user_client, add_provider(app), {"a.txt": GARDEN})

    async def down(*_):
        raise ProviderError("unreachable", "Le serveur ne répond pas.")

    monkeypatch.setattr(OpenAICompatClient, "embeddings", down)
    response = await user_client.post(
        f"/api/workspaces/{workspace}/documents/search", json={"question": "eau"}
    )
    assert (response.status_code, response.json()["detail"]) == (502, "Le serveur ne répond pas.")


async def test_the_part_of_a_long_text_around_a_passage(app, user_client, monkeypatch):
    monkeypatch.setattr("llamatch.api.documents.PREVIEW_CHARS", 100)
    text = "".join(f"{n:05d}" for n in range(100))
    _, ids = await filled(app, user_client, add_provider(app), {"a.txt": text})
    url = f"/api/documents/{ids['a.txt']}/text"
    assert (await user_client.get(url)).json() == {
        "text": text[:100],
        "truncated": True,
        "start": 0,
    }
    part = (await user_client.get(f"{url}?around=250")).json()
    assert (part["start"], part["text"]) == (200, text[200:300])
    assert (await user_client.get(f"{url}?around=499")).json()["start"] == 400


def test_words():
    assert words_of("L'été, à 7 h : le Préavis n°23") == {"ete", "7", "preavis", "n", "23"} - {"n"}
