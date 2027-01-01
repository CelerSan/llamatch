"""Step 44: documents of a workspace — files, folders and web pages read in the background."""

import asyncio

import httpx
import pytest

from llamatch.config import get_settings
from llamatch.documents import DocumentWorker, documents_dir
from llamatch.net_guard import BlockedAddressError, PinnedTransport
from llamatch.web_pages import PageError, clean_url, read_page
from tests.conftest import new_client
from tests.test_attachments import PNG, b64
from tests.test_documents import make_docx, make_pdf

ARTICLE = """<!doctype html><html lang="fr"><head><meta charset="utf-8">
<title>Les lamas du Pérou</title></head><body>
<nav><a href="/">Accueil</a> <a href="/pub">Publicité à ignorer</a></nav>
<article><h1>Les lamas du Pérou</h1>
<p>Le lama est élevé dans les Andes depuis plus de quatre mille ans pour sa laine.</p>
<h2>Son régime</h2><span class="mw-editsection">[modifier]</span>
<p>Il mange surtout de l'herbe, et peut se passer d'eau pendant plusieurs jours de marche.
<sup class="reference"><a href="#n9">[9]</a></sup></p>
</article><footer>Mentions légales</footer><script>alert(1)</script></body></html>"""


class Site(httpx.AsyncBaseTransport):
    """A little web site in memory (rule 5: never the internet)."""

    def __init__(self) -> None:
        self.article = ARTICLE
        self.requests: list[httpx.Request] = []

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        match request.url.path:
            case "/article":
                return httpx.Response(
                    200, html=self.article, headers={"content-type": "text/html; charset=utf-8"}
                )
            case "/guide.pdf":
                pdf = make_pdf(["Guide des lamas"])
                return httpx.Response(200, content=pdf, headers={"content-type": "application/pdf"})
            case "/photo":
                return httpx.Response(200, content=PNG, headers={"content-type": "image/png"})
            case "/vide":
                return httpx.Response(200, html="<html><body></body></html>")
            case "/enorme":
                return httpx.Response(200, content=b"a" * (1024 * 1024 + 1))
            case "/boucle":
                return httpx.Response(302, headers={"location": "/boucle"})
            case "/interne":
                raise BlockedAddressError("Adresse interdite.")
        return httpx.Response(404)


@pytest.fixture
def site(app) -> Site:
    app.state.documents.transport = Site()
    return app.state.documents.transport


async def workspace_of(client) -> str:
    return (await client.get("/api/workspaces")).json()[0]["id"]


async def send_file(client, workspace, data: bytes, name: str, path: str | None = None):
    return await client.post(
        f"/api/workspaces/{workspace}/documents",
        json={"filename": name, "data_base64": b64(data), "path": path},
    )


async def read(app, client, response) -> dict:
    """The document once the worker is done with it."""
    assert response.status_code in (200, 201), response.text
    assert response.json()["status"] == "pending"
    await app.state.documents.idle()
    return (await client.get(f"/api/documents/{response.json()['id']}")).json()


async def text_of(client, document: dict) -> str:
    response = await client.get(f"/api/documents/{document['id']}/text")
    assert response.status_code == 200, response.text
    return response.json()["text"]


# --- files -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "data", "expected"),
    [
        ("notes.txt", "Une note très simple.".encode(), "Une note très simple."),
        ("page.md", b"# Titre\n\nUn paragraphe.", "# Titre\n\nUn paragraphe."),
        ("table.csv", b"nom,age\nLama,4\n", "nom,age\nLama,4"),
        ("contrat.pdf", make_pdf(["Article un", "Article deux"]), "--- Page 2 ---\nArticle deux"),
        ("rapport.docx", make_docx(), "# Rapport annuel"),
    ],
)
async def test_the_text_of_each_kind_of_file_is_read(app, user_client, name, data, expected):
    workspace = await workspace_of(user_client)
    document = await read(app, user_client, await send_file(user_client, workspace, data, name))
    assert (document["status"], document["error"], document["name"]) == ("done", None, name)
    assert document["size"] == len(data)
    text = await text_of(user_client, document)
    assert expected in text
    assert document["chars"] == len(text)
    # Only the text is kept.
    assert [p.suffix for p in documents_dir().rglob("*") if p.is_file()] == [".txt"]


@pytest.mark.parametrize(
    ("name", "data", "message"),
    [
        ("abime.pdf", b"%PDF-1.7 rien", "Le PDF est abîmé ou illisible."),
        ("scan.pdf", make_pdf([""]), "scanné"),
        ("photo.png", PNG, "Type de fichier non pris en charge"),
        ("blanc.txt", b"   \n ", "texte"),
    ],
)
async def test_a_file_that_cannot_be_read_says_why(app, user_client, name, data, message):
    workspace = await workspace_of(user_client)
    document = await read(app, user_client, await send_file(user_client, workspace, data, name))
    assert document["status"] == "error"
    assert message in document["error"]
    assert (await user_client.get(f"/api/documents/{document['id']}/text")).status_code == 404
    # Sent again: replaced, not refused as a duplicate.
    again = await read(app, user_client, await send_file(user_client, workspace, data, name))
    listed = (await user_client.get(f"/api/workspaces/{workspace}/documents")).json()
    assert [d["id"] for d in listed] == [again["id"]]


async def test_the_error_is_written_in_the_users_language(app, user_client):
    workspace = await workspace_of(user_client)
    user_client.headers["Accept-Language"] = "en"
    response = await send_file(user_client, workspace, PNG, "photo.png")
    assert (await read(app, user_client, response))["error"].startswith("Unsupported file type")


async def test_the_same_content_is_added_only_once_per_workspace(app, user_client):
    first = await workspace_of(user_client)
    second = (await user_client.post("/api/workspaces", json={"name": "Autre"})).json()["id"]
    assert (await send_file(user_client, first, b"Bonjour", "a.txt")).status_code == 201
    again = await send_file(user_client, first, b"Bonjour", "autre nom.txt")
    assert again.status_code == 409
    assert again.json()["detail"] == "Ce workspace contient déjà ce document (« a.txt »)."
    assert (await send_file(user_client, second, b"Bonjour", "a.txt")).status_code == 201


async def test_size_limits_and_folders(app, user_client, monkeypatch):
    workspace = await workspace_of(user_client)
    monkeypatch.setenv("LLAMATCH_MAX_UPLOAD_MB", "1")
    get_settings.cache_clear()
    big = await send_file(user_client, workspace, b"a" * (1024 * 1024 + 1), "gros.txt")
    assert big.status_code == 422
    assert (await send_file(user_client, workspace, b"", "vide.txt")).status_code == 422
    response = await send_file(user_client, workspace, b"Salut", "../../a.txt", "Projet/docs/a.txt")
    document = await read(app, user_client, response)
    assert (document["name"], document["path"]) == ("a.txt", "Projet/docs/a.txt")


async def test_a_document_is_deleted_with_its_text(app, user_client):
    workspace = await workspace_of(user_client)
    document = await read(app, user_client, await send_file(user_client, workspace, b"Un", "a.txt"))
    assert (await user_client.delete(f"/api/documents/{document['id']}")).status_code == 204
    assert (await user_client.get(f"/api/documents/{document['id']}")).status_code == 404
    assert [p for p in documents_dir().rglob("*") if p.is_file()] == []


async def test_deleted_while_it_was_being_read(app, user_client):
    workspace = await workspace_of(user_client)
    response = await send_file(user_client, workspace, b"Un", "a.txt")
    await user_client.delete(f"/api/documents/{response.json()['id']}")
    await app.state.documents.idle()
    assert [p for p in documents_dir().rglob("*") if p.is_file()] == []


async def test_idle_returns_when_a_task_has_just_finished(app, monkeypatch):
    """Its removal from the list is still waiting for its turn: idle() used to loop for ever."""
    worker = app.state.documents
    done = asyncio.get_running_loop().create_future()
    done.set_result(None)
    worker._tasks.add(done)
    done.add_done_callback(worker._tasks.discard)
    turns = 0

    async def gather(*tasks, **options):
        nonlocal turns
        turns += 1
        assert turns < 100, "idle() never lets the task go"
        return await real(*tasks, **options)

    real = asyncio.gather
    monkeypatch.setattr(asyncio, "gather", gather)
    await worker.idle()
    assert not worker._tasks


async def test_deleting_the_workspace_or_the_account_deletes_the_files(
    app, admin_client, user_client
):
    kept = await workspace_of(user_client)
    gone = (await user_client.post("/api/workspaces", json={"name": "Autre"})).json()["id"]
    await read(app, user_client, await send_file(user_client, kept, b"Un", "a.txt"))
    await read(app, user_client, await send_file(user_client, gone, b"Deux", "b.txt"))
    await user_client.delete(f"/api/workspaces/{gone}?confirm=true")
    assert len([p for p in documents_dir().rglob("*.txt")]) == 1
    users = (await admin_client.get("/api/admin/users")).json()
    alice = next(u["id"] for u in users if u["username"] == "alice")
    assert (await admin_client.delete(f"/api/admin/users/{alice}")).status_code == 204
    assert list(documents_dir().iterdir()) == []


async def test_waiting_documents_are_read_at_the_next_start(app, user_client, monkeypatch):
    workspace = await workspace_of(user_client)
    monkeypatch.setattr(DocumentWorker, "submit", lambda *_: None)  # Llamatch stops here
    response = await send_file(user_client, workspace, b"Un", "a.txt")
    monkeypatch.undo()
    app.state.documents.start(app.state.engine, app.state.secret_box)
    assert (await read(app, user_client, response))["status"] == "done"


# --- privacy -------------------------------------------------------------------------------


async def test_documents_belong_to_one_user_and_one_workspace(
    app, user_client, other_user_client, site
):
    workspace = await workspace_of(user_client)
    other = (await user_client.post("/api/workspaces", json={"name": "Autre"})).json()["id"]
    document = await read(app, user_client, await send_file(user_client, workspace, b"Un", "a.txt"))
    assert (await user_client.get(f"/api/workspaces/{other}/documents")).json() == []

    one = f"/api/documents/{document['id']}"
    documents = f"/api/workspaces/{workspace}/documents"
    for method, url, body in [
        ("GET", documents, None),
        ("POST", documents, {"filename": "x.txt", "data_base64": b64(b"x")}),
        ("POST", f"{documents}/page", {"url": "https://exemple.fr/article"}),
        ("GET", one, None),
        ("GET", f"{one}/text", None),
        ("POST", f"{one}/refresh", None),
        ("DELETE", one, None),
    ]:
        response = await other_user_client.request(method, url, json=body)
        assert response.status_code == 404, f"{method} {url}"
    assert (await user_client.get(one)).status_code == 200


# --- web pages -----------------------------------------------------------------------------


async def add_page(client, workspace, url):
    return await client.post(f"/api/workspaces/{workspace}/documents/page", json={"url": url})


async def test_a_web_page_keeps_its_title_address_and_main_text(app, user_client, site):
    workspace = await workspace_of(user_client)
    response = await add_page(user_client, workspace, "exemple.fr/article#suite")
    document = await read(app, user_client, response)
    assert document["status"] == "done", document["error"]
    assert document["name"] == "Les lamas du Pérou"
    assert document["url"] == "https://exemple.fr/article"
    text = await text_of(user_client, document)
    assert "élevé dans les Andes" in text and "Son régime" in text
    assert "Publicité" not in text and "alert" not in text
    assert "[" not in text and "jours de marche." in text
    assert (await add_page(user_client, workspace, "https://exemple.fr/article")).status_code == 409


async def test_refreshing_a_page(app, user_client, site):
    workspace = await workspace_of(user_client)
    document = await read(
        app, user_client, await add_page(user_client, workspace, "https://exemple.fr/article")
    )
    site.article = ARTICLE.replace("quatre mille", "cinq mille")
    refresh = f"/api/documents/{document['id']}/refresh"
    document = await read(app, user_client, await user_client.post(refresh))
    assert "cinq mille" in await text_of(user_client, document)
    # The site is down: the previous text stays, with the reason.
    app.state.documents.transport = httpx.MockTransport(lambda _: httpx.Response(503))
    document = await read(app, user_client, await user_client.post(refresh))
    assert document["status"] == "done"
    assert document["error"] == "Le site a refusé la page (code 503)."
    assert "cinq mille" in await text_of(user_client, document)
    # A file cannot be refreshed.
    file = await read(app, user_client, await send_file(user_client, workspace, b"Un", "a.txt"))
    assert (await user_client.post(f"/api/documents/{file['id']}/refresh")).status_code == 422


async def test_a_pdf_behind_an_address(app, user_client, site):
    workspace = await workspace_of(user_client)
    response = await add_page(user_client, workspace, "https://exemple.fr/guide.pdf")
    document = await read(app, user_client, response)
    assert (document["name"], document["mime_type"]) == ("guide.pdf", "application/pdf")


@pytest.mark.parametrize(
    ("path", "message"),
    [
        ("absente", "code 404"),
        ("photo", "ni une page web"),
        ("vide", "Aucun texte trouvé"),
        ("enorme", "taille maximale (1 Mo)"),
        ("boucle", "sans fin"),
        ("interne", "Adresse interdite."),
    ],
)
async def test_pages_that_cannot_be_read(app, user_client, site, monkeypatch, path, message):
    monkeypatch.setenv("LLAMATCH_MAX_UPLOAD_MB", "1")
    get_settings.cache_clear()
    workspace = await workspace_of(user_client)
    response = await add_page(user_client, workspace, f"https://exemple.fr/{path}")
    document = await read(app, user_client, response)
    assert document["status"] == "error"
    assert message in document["error"]


@pytest.mark.parametrize(
    "url",
    ["", "ftp://exemple.fr/a", "file:///etc/passwd", "https://moi:secret@exemple.fr", "http://a b"],
)
def test_wrong_addresses(url):
    with pytest.raises(PageError):
        clean_url(url)


def test_latin1_pages_keep_their_accents():
    page = read_page(ARTICLE.encode("latin-1"), "text/html", "iso-8859-1", "https://exemple.fr/a")
    assert "élevé dans les Andes" in page.text


@pytest.mark.parametrize(
    "url", ["http://127.0.0.1:8100/api/health", "http://localhost/", "http://192.168.1.1/"]
)
async def test_private_addresses_are_refused_by_default(app, user_client, url):
    """Through the real transport: refused before any connection."""
    workspace = await workspace_of(user_client)
    document = await read(app, user_client, await add_page(user_client, workspace, url))
    assert document["status"] == "error"
    assert document["error"].startswith("Adresse interdite : page de cette machine ou du réseau")


class Recorder(httpx.AsyncBaseTransport):
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(200, text="ok")


async def fetch(url: str, addresses: list[str], monkeypatch, allow_private=False) -> httpx.Request:
    async def resolve(host, port):
        return addresses

    monkeypatch.setattr("llamatch.net_guard.resolve", resolve)
    transport = PinnedTransport(allow_private)
    transport.inner = Recorder()
    async with httpx.AsyncClient(transport=transport) as client:
        await client.get(url)
    return transport.inner.requests[0]


async def test_the_checked_address_is_the_one_reached(monkeypatch):
    request = await fetch("https://exemple.fr/a", ["93.184.216.34"], monkeypatch)
    assert request.url.host == "93.184.216.34"
    assert request.headers["host"] == "exemple.fr"
    assert request.extensions["sni_hostname"] == "exemple.fr"


@pytest.mark.parametrize("address", ["127.0.0.1", "10.0.0.2", "169.254.169.254", "::1", "0.0.0.0"])
async def test_a_public_name_leading_inside_is_refused(monkeypatch, address):
    with pytest.raises(BlockedAddressError):
        await fetch("https://exemple.fr/a", ["93.184.216.34", address], monkeypatch)


async def test_private_addresses_when_allowed(monkeypatch):
    request = await fetch("http://nas.maison/a", ["192.168.1.9"], monkeypatch, allow_private=True)
    assert request.url.host == "192.168.1.9"
    with pytest.raises(BlockedAddressError):  # cloud metadata: never
        await fetch("http://nas.maison/a", ["169.254.169.254"], monkeypatch, allow_private=True)


async def test_documents_need_a_session(app):
    async with new_client(app) as client:
        assert (await client.get("/api/workspaces/x/documents")).status_code == 401
