"""Step 71: a backup brings back the data of every step, used through a second Llamatch."""

import shutil

from sqlmodel import Session, select

from llamatch import backup
from llamatch.config import get_settings
from llamatch.main import create_app
from llamatch.models import Provider
from tests.conftest import TEST_PASSWORD, RoutingTransport, new_client
from tests.test_imports import SECRET, archive_of, comparable, full  # noqa: F401

LISTS = ("/api/workspaces", "/api/conversations", "/api/personas", "/api/commands")


async def everything_read(client, workspace: str) -> dict:
    """What the user sees: the lists, the search, the documents, and the whole workspace."""
    seen = {path: (await client.get(path)).json() for path in LISTS}
    documents = f"/api/workspaces/{workspace}/documents"
    seen["documents"] = (await client.get(documents)).json()
    seen["passages"] = (
        await client.post(f"{documents}/search", json={"question": "la laine du lama"})
    ).json()
    seen["search"] = (await client.post("/api/search", json={"query": "deux"})).json()
    for conversation in seen["/api/conversations"]:
        path = f"/api/conversations/{conversation['id']}"
        seen[path] = (await client.get(path)).json()
    return seen


async def test_a_backup_brings_back_the_data_of_every_step(
    app,
    user_client,
    full,  # noqa: F811
    tmp_path,
    monkeypatch,
):
    command = await user_client.post(
        "/api/commands", json={"name": "resume", "instructions": "Résume."}
    )
    assert command.status_code == 201, command.text
    before = await everything_read(user_client, full)
    files = comparable(await archive_of(user_client, full))
    assert all(before.values())  # each list, and both searches, found something
    assert any(c["pinned"] for c in before["/api/conversations"])

    # Saved while Llamatch runs, then restored in an empty folder, on another machine.
    data = get_settings().data_dir
    archive = backup.create(data, tmp_path / "sauvegardes")
    restored = tmp_path / "ailleurs"
    backup.restore(restored, archive.parent, archive.name)
    uploads = {p.relative_to(data) for p in data.rglob("uploads/**/*")}
    assert uploads and uploads == {p.relative_to(restored) for p in restored.rglob("uploads/**/*")}

    monkeypatch.setenv("LLAMATCH_DATA_DIR", str(restored))
    get_settings.cache_clear()
    other = create_app()
    other.state.model_catalog.transport = RoutingTransport()
    async with other.router.lifespan_context(other), new_client(other) as client:
        answer = await client.post(
            "/api/auth/login", json={"username": "alice", "password": TEST_PASSWORD}
        )
        assert answer.status_code == 200, answer.text
        assert await everything_read(client, full) == before
        assert comparable(await archive_of(client, full)) == files
        # The key came along: saved API keys can still be read.
        with Session(other.state.engine) as db:
            provider = db.exec(select(Provider)).one()
            assert other.state.secret_box.decrypt(provider.api_key_encrypted) == SECRET
    shutil.rmtree(restored)
