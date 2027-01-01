"""Step 66: exporting a workspace, and importing exported conversations and workspaces."""

import copy
import io
import json
import re
import zipfile
from pathlib import Path

import pytest
from sqlmodel import Session, select

from fake_llm.app import beep_wav
from llamatch import document_settings
from llamatch.attachments import file_path, uploads_dir
from llamatch.config import get_settings
from llamatch.document_settings import DocumentSettings
from llamatch.documents import documents_dir
from llamatch.models import (
    Artifact,
    Attachment,
    Conversation,
    Document,
    Message,
    Persona,
    Provider,
    Workspace,
)
from llamatch.workspace_format import MANIFEST
from tests.export_reference import build_reference
from tests.test_attachments import PNG, b64
from tests.test_conversations import user_id
from tests.test_documents import make_pdf
from tests.test_workspace_documents import read, send_file

FIXTURES = Path(__file__).parent / "fixtures"
REFERENCE = json.loads((FIXTURES / "export_reference.json").read_text())
SECRET = "sk-tres-secret-1234"


def as_version(version: int) -> dict:
    """The reference conversation, as that version of Llamatch exported it."""
    data = copy.deepcopy(REFERENCE)
    data["llamatch_export_version"] = version
    if version < 3:
        del data["artifacts"]
    if version >= 2:
        data["messages"][1]["metadata"]["tool_rounds"] = [
            {
                "content": "Je compte.",
                "calls": [
                    {"id": "c1", "name": "calculator", "arguments": "{}", "status": "success"}
                ],
            }
        ]
    return data


async def send_import(client, content, workspace: str | None = None):
    body = content if isinstance(content, bytes) else json.dumps(content).encode()
    return await client.post(
        "/api/import", content=body, params={"workspace_id": workspace} if workspace else {}
    )


async def new_workspace(client, name="Copie") -> str:
    return (await client.post("/api/workspaces", json={"name": name})).json()["id"]


async def exported(client, conversation_id: str) -> dict:
    return (await client.get(f"/api/conversations/{conversation_id}/export")).json()


def normal(data: dict) -> dict:
    """An export without what an import changes: identifiers are numbered in the order of the
    file."""
    text = json.dumps(data, ensure_ascii=False)
    for number, a in enumerate(data.get("artifacts", [])):
        text = text.replace(a["id"], f"art_{number}")
    data = json.loads(text)
    numbers = {m["id"]: n for n, m in enumerate(data["messages"], start=1)} | {None: None}
    for m in data["messages"]:
        m["id"], m["parent_id"] = numbers[m["id"]], numbers[m["parent_id"]]
    for a in data.get("artifacts", []):
        for v in a["versions"]:
            v["message_id"] = numbers[v["message_id"]]
    leaf = data["conversation"]["current_leaf_id"]
    data["conversation"]["current_leaf_id"] = numbers[leaf]
    del data["exported_at"]
    return data


def everything(db: Session) -> dict:
    """How many rows and files there are, to see that nothing was imported by halves."""
    db.expire_all()
    tables = (Workspace, Conversation, Message, Artifact, Attachment, Persona, Document)
    rows = {t.__name__: len(db.exec(select(t)).all()) for t in tables}
    data = get_settings().data_dir
    files = [
        p for folder in (uploads_dir(), documents_dir()) for p in folder.rglob("*") if p.is_file()
    ]
    return {**rows, "files": len(files), "work": len(list(data.glob(".llamatch-*")))}


# --- a conversation -----------------------------------------------------------------------


@pytest.mark.parametrize("version", [1, 2, 3])
async def test_a_conversation_of_any_version_comes_back_identical(app, user_client, version):
    provider(app)
    data = as_version(version)
    response = await send_import(user_client, data)
    assert response.status_code == 201, response.text
    report = response.json()
    assert (report["conversations"], report["messages"]) == (1, 8)
    assert report["artifacts"] == (1 if version == 3 else 0)
    assert report["workspace_created"] is False and report["warnings"] == []
    again = await exported(user_client, report["conversation_id"])
    expected = normal({"artifacts": [], **data, "llamatch_export_version": 3})
    assert normal(again) == expected
    # Its branches are there: two variants of the second question.
    opened = (await user_client.get(f"/api/conversations/{report['conversation_id']}")).json()
    assert [m["content"] for m in opened["messages"]][2] == "DEUX"
    assert opened["messages"][2]["sibling_count"] == 2


def provider(app, name="Faux LLM", **fields) -> int:
    with Session(app.state.engine) as db:
        row = Provider(name=name, base_url="http://fake-llm/v1", **fields)
        db.add(row)
        db.commit()
        return row.id


async def test_importing_twice_makes_two_conversations_with_their_own_ids(app, user_client):
    provider(app)
    data = as_version(3)
    data["messages"][7]["content"] = "Voici :\n[[artifact:art_a1b2c3:v2]]\nart_zzz"
    data["messages"][6]["content"] = "@art_a1b2c3 en rouge"
    first = (await send_import(user_client, data)).json()["conversation_id"]
    second = (await send_import(user_client, data)).json()["conversation_id"]
    assert first != second
    exports = [await exported(user_client, c) for c in (first, second)]
    ids = {e["artifacts"][0]["id"] for e in exports}
    assert len(ids) == 2 and "art_a1b2c3" not in ids
    for e in exports:  # the answers show their own artifact
        own = e["artifacts"][0]["id"]
        assert e["messages"][7]["content"] == f"Voici :\n[[artifact:{own}:v2]]\nart_zzz"
        assert e["messages"][6]["content"] == f"@{own} en rouge"


async def test_a_model_that_is_not_here_keeps_its_name(user_client):
    report = (await send_import(user_client, as_version(3))).json()
    assert "fake-echo" in report["warnings"][0]
    opened = (await user_client.get(f"/api/conversations/{report['conversation_id']}")).json()
    assert opened["last_model"] == "fake-echo" and opened["last_provider_id"] is None
    answer = opened["messages"][1]
    assert (answer["model"], answer["provider_id"]) == ("fake-echo", None)
    assert answer["content"] == "Écho : un"


async def test_a_disabled_provider_is_not_used(app, user_client):
    provider(app, enabled=False)
    report = (await send_import(user_client, as_version(3))).json()
    opened = (await user_client.get(f"/api/conversations/{report['conversation_id']}")).json()
    assert opened["last_provider_id"] is None


async def test_the_destination_is_chosen_among_ones_own(user_client, other_user_client, client):
    mine, theirs = await new_workspace(user_client), await new_workspace(other_user_client)
    report = (await send_import(user_client, as_version(3), mine)).json()
    assert report["workspace_id"] == mine
    assert (await send_import(user_client, as_version(3), theirs)).status_code == 404
    assert (await other_user_client.get("/api/conversations")).json() == []
    path = f"/api/conversations/{report['conversation_id']}"
    assert (await other_user_client.get(path)).status_code == 404
    client.cookies.clear()
    assert (await send_import(client, as_version(3))).status_code == 401


async def test_an_answer_being_written_is_no_longer(user_client):
    data = as_version(3)
    data["messages"][7]["status"] = "streaming"
    report = (await send_import(user_client, data)).json()
    again = await exported(user_client, report["conversation_id"])
    assert again["messages"][7]["status"] == "interrupted"


def change(path: str, value):
    """A file with one wrong thing in it."""

    def apply(data: dict) -> None:
        *parents, last = [int(p) if p.isdigit() else p for p in path.split(".")]
        target = data
        for p in parents:
            target = target[p]
        target[last] = value

    return apply


WRONG = {
    "not an export": change("llamatch_export_version", None),
    "boolean version": change("llamatch_export_version", True),
    "future version": change("llamatch_export_version", 4),
    "unknown role": change("messages.0.role", "robot"),
    "unknown parent": change("messages.3.parent_id", 999),
    "a loop": change("messages.0.parent_id", 8),
    "its own parent": change("messages.3.parent_id", 4),
    "same id twice": change("messages.3.id", 1),
    "unknown leaf": change("conversation.current_leaf_id", 999),
    "not a date": change("messages.2.created_at", "hier"),
    "date out of range": change("messages.2.created_at", "0001-01-01T00:00:00+14:00"),
    "version missing": change("artifacts.0.versions.1.number", 3),
    "unknown author message": change("artifacts.0.versions.0.message_id", 999),
    "sources not a list": change("messages.1.metadata", {"sources": "x"}),
    "script in a source": change(
        "messages.1.metadata",
        {
            "sources": [
                {"n": 1, "document_id": "a", "name": "a", "text": "a", "url": "javascript:x()"}
            ]
        },
    ),
    "half a character": change("messages.0.content", "\ud800"),
    "bad attachment": change(
        "messages.0.attachments",
        [
            {
                "filename": "x.png",
                "mime_type": "image/png",
                "size": 9,
                "data_base64": b64(PNG[:20] + b"\x00" * 9),
            }
        ],
    ),
}


@pytest.mark.parametrize("name", WRONG)
async def test_a_wrong_file_is_refused_whole(user_client, db_session, name):
    data = as_version(3)
    # A good file first: written aside, it must not stay.
    data["messages"][6]["attachments"] = [
        {"filename": "a.png", "mime_type": "image/png", "size": 9, "data_base64": b64(PNG)}
    ]
    WRONG[name](data)
    before = everything(db_session)
    response = await send_import(user_client, data)
    assert response.status_code == 422, response.text
    assert response.json()["detail"]
    assert everything(db_session) == before


@pytest.mark.parametrize(
    "content",
    [b"", b"bonjour", b"[1, 2", b"[]", b"[" * 100_000, b'{"a": NaN}', b"\xff\xfe", b"PK\x03\x04x"],
)
async def test_unreadable_files_are_refused(user_client, db_session, content):
    before = everything(db_session)
    assert (await send_import(user_client, content)).status_code == 422
    assert everything(db_session) == before


# --- a workspace --------------------------------------------------------------------------


@pytest.fixture
async def full(app, user_client, db_session):
    """A workspace with a bit of everything."""
    owner = user_id(app, "alice")
    workspace = Workspace(
        user_id=owner,
        name="Lamas",
        icon="book",
        instructions="Parle des lamas.",
        settings={
            "switches": {"visuals": False},
            "allowed_tools": ["calculator", "search_documents"],
            "tool_modes": {"calculator": "forbidden", "search_documents": "auto"},
        },
    )
    db_session.add(workspace)
    db_session.commit()
    conversation = build_reference(db_session, owner)
    source = db_session.exec(select(Provider)).one()
    source.api_key_last4 = "1234"
    source.api_key_encrypted = app.state.secret_box.encrypt(SECRET)
    document_settings.save(
        workspace,
        DocumentSettings(
            engine="provider", provider_id=source.id, model="fake-embed", chunk_size=800
        ),
    )
    db_session.add(workspace)
    db_session.commit()  # the database is free for the requests below
    persona = (
        await user_client.post(
            "/api/personas",
            json={
                "name": "Berger",
                "provider_id": source.id,
                "model": "fake-echo",
                "system_prompt": "Tu gardes les lamas.",
                "temperature": 0.4,
                "allowed_tools": ["calculator"],
                "tool_modes": {"calculator": "confirm"},
            },
        )
    ).json()
    await user_client.put(f"/api/personas/{persona['id']}/avatar", json={"data_base64": b64(PNG)})
    pdf = await send_file(
        user_client, workspace.public_id, make_pdf(["Le lama", "Sa laine"]), "l.pdf"
    )
    document = await read(app, user_client, pdf)
    assert document["status"] == "done" and document["indexed"] > 0, document

    db_session.expire_all()
    row = db_session.exec(select(Persona)).one()
    workspace.default_persona_id = row.id
    workspace.default_provider_id, workspace.default_model = source.id, "fake-echo"
    conversation.workspace_id = workspace.id
    conversation.persona_id = row.id
    conversation.reasoning_level = "low"
    conversation.visuals_enabled = False
    conversation.allowed_tools = ["calculator"]
    conversation.last_provider_id, conversation.last_model = source.id, "fake-echo"
    messages = db_session.exec(select(Message).order_by(Message.id)).all()
    messages[7].content = "Voir [1]\n[[artifact:art_a1b2c3:v2]]"
    messages[7].meta = {
        "persona": {"id": row.public_id, "name": "Berger"},
        "sources": [
            {
                "n": 1,
                "document_id": document["id"],
                "name": "l.pdf",
                "url": None,
                "page": 1,
                "heading": "",
                "start": 0,
                "text": "Le lama",
                "score": 0.9,
            }
        ],
    }
    for name, data, mime, said in (
        ("photo.png", PNG, "image/png", None),
        ("note.wav", beep_wav(), "audio/wav", "Bonjour le lama."),
        ("code.py", "print('é')\n".encode(), "text/x-python", None),
        ("doc.pdf", make_pdf(["Un PDF"]), "application/pdf", "--- page 1 ---\nUn PDF"),
    ):
        attachment = Attachment(
            user_id=owner,
            message_id=messages[6].id,
            filename=name,
            mime_type=mime,
            size=len(data),
            storage_name=f"{name.encode().hex():0>32}.{name.split('.')[1]}",
        )
        db_session.add(attachment)
        path = file_path(attachment)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        if said is not None:
            path.with_name(f"{path.name}.txt").write_text(said)
    db_session.add_all([workspace, conversation, messages[7]])
    db_session.add(
        Conversation(
            user_id=owner, workspace_id=workspace.id, title="Vide", title_is_auto=True, pinned=True
        )
    )
    db_session.commit()
    return workspace.public_id


async def archive_of(client, workspace: str) -> bytes:
    response = await client.get(f"/api/workspaces/{workspace}/export")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/zip"
    return response.content


def unpacked(data: bytes) -> dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        return {name: z.read(name) for name in z.namelist()}


def packed(files: dict[str, bytes | str]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, content in files.items():
            z.writestr(name, content)
    return out.getvalue()


async def test_the_archive_has_everything_but_secrets(user_client, full):
    response = await user_client.get(f"/api/workspaces/{full}/export")
    assert 'filename="llamatch-lamas.zip"' in response.headers["content-disposition"]
    files = unpacked(response.content)
    assert sorted(files) == [
        "conversations/0001.json",
        "conversations/0002.json",
        "documents/0001.txt",
        "personas/0001.webp",
        MANIFEST,
    ]
    manifest = json.loads(files[MANIFEST])
    assert manifest["llamatch_workspace_version"] == 1
    assert manifest["workspace"]["document_search"]["source_name"] == "Faux LLM"
    assert manifest["personas"][0]["system_prompt"] == "Tu gardes les lamas."
    assert manifest["conversations"][0]["transcripts"][0]["text"] == "Bonjour le lama."
    assert b"Sa laine" in files["documents/0001.txt"]
    everything_written = b"".join(files.values())
    for secret in (SECRET.encode(), b"1234", b"http://fake-llm", b"alice"):
        assert secret not in everything_written.replace(b"art_a1b2c3", b""), secret
    assert not list(get_settings().data_dir.glob(".llamatch-*"))


def comparable(data: bytes) -> dict:
    """An archive without what an import changes."""
    files = unpacked(data)
    manifest = json.loads(files[MANIFEST])
    del manifest["exported_at"]
    ids = [p["id"] for p in manifest["personas"]] + [d["id"] for d in manifest["documents"]]
    text = json.dumps(manifest)
    conversations = []
    for c in manifest["conversations"]:
        exported = json.loads(files[c["file"]])
        numbers = {m["id"]: n for n, m in enumerate(exported["messages"], start=1)}
        conversations.append(json.dumps(normal(exported)))
        for s in c["transcripts"]:
            s["message_id"] = numbers[s["message_id"]]
    text = json.dumps(manifest)
    for number, old in enumerate(ids):
        text = text.replace(old, f"ID{number}")
        conversations = [c.replace(old, f"ID{number}") for c in conversations]
    others = {k: v for k, v in files.items() if not k.endswith(".json")}
    return {
        "manifest": json.loads(text),
        "conversations": [json.loads(c) for c in conversations],
        "files": {k: v if k.endswith(".txt") else len(v) > 0 for k, v in others.items()},
    }


async def test_a_workspace_comes_back_identical(app, user_client, full):
    archive = await archive_of(user_client, full)
    response = await send_import(user_client, archive)
    assert response.status_code == 201, response.text
    report = response.json()
    assert report["workspace_created"] and report["workspace_name"] == "Lamas (importé)"
    assert report["workspace_id"] != full
    counts = ("conversations", "messages", "artifacts", "attachments", "personas", "documents")
    assert [report[name] for name in counts] == [2, 8, 1, 4, 1, 1]
    assert report["warnings"] == []
    await app.state.documents.idle()

    before, after = (
        comparable(a) for a in (archive, await archive_of(user_client, report["workspace_id"]))
    )
    assert after["manifest"]["workspace"].pop("name") == "Lamas (importé)"
    assert before["manifest"]["workspace"].pop("name") == "Lamas"
    assert after == before

    # The documents are indexed again, and the answer cites the copy's own document.
    documents = (
        await user_client.get(f"/api/workspaces/{report['workspace_id']}/documents")
    ).json()
    assert documents[0]["status"] == "done" and documents[0]["indexed"] > 0
    listed = (
        await user_client.get("/api/conversations", params={"workspace_id": report["workspace_id"]})
    ).json()
    opened = (
        await user_client.get(
            f"/api/conversations/{next(c['id'] for c in listed if c['title'] != 'Vide')}"
        )
    ).json()
    assert opened["messages"][-1]["metadata"]["sources"][0]["document_id"] == documents[0]["id"]
    personas = (await user_client.get("/api/personas")).json()
    mine = next(p for p in personas if p["workspace_id"] == report["workspace_id"])
    assert opened["persona_id"] == mine["id"] and mine["avatar_url"]
    # « Toujours autoriser » is a decision of this user, here: it does not travel.
    with Session(app.state.engine) as db:
        found = db.exec(select(Conversation).where(Conversation.public_id == opened["id"])).one()
        assert found.allowed_tools is None


async def test_deleting_the_copy_leaves_the_original(app, user_client, full):
    archive = await archive_of(user_client, full)
    copied = (await send_import(user_client, archive)).json()["workspace_id"]
    await app.state.documents.idle()
    await user_client.delete(f"/api/workspaces/{copied}?confirm=true")
    now, before = comparable(await archive_of(user_client, full)), comparable(archive)
    for part in before:
        assert (
            json.dumps(now[part], indent=1, default=str).splitlines()
            == json.dumps(before[part], indent=1, default=str).splitlines()
        )


async def test_importing_into_an_existing_workspace_keeps_its_settings(app, user_client, full):
    archive = await archive_of(user_client, full)
    target = await new_workspace(user_client, "Le mien")
    settings = (await user_client.get(f"/api/workspaces/{target}")).json()
    first = (await send_import(user_client, archive, target)).json()
    assert first["workspace_created"] is False and first["documents"] == 1
    second = (await send_import(user_client, archive, target)).json()
    assert second["documents"] == 0 and second["conversations"] == 2
    assert second["warnings"] == [
        "1 document était déjà dans ce workspace : il n'a pas été ajouté une deuxième fois."
    ]
    now = (await user_client.get(f"/api/workspaces/{target}")).json()
    for changing in ("conversation_count", "updated_at"):
        del now[changing], settings[changing]
    assert now == settings


async def test_on_another_llamatch(app, user_client, other_user_client, db_session, full):
    """Without its provider: everything is there, the models are said to be missing."""
    archive = await archive_of(user_client, full)
    source = db_session.exec(select(Provider)).one()
    source.name = "Un autre"
    db_session.add(source)
    db_session.commit()
    report = (await send_import(other_user_client, archive)).json()
    assert report["messages"] == 8 and "fake-echo" in report["warnings"][0]
    assert any("embeddings" in w for w in report["warnings"])
    workspace = (await other_user_client.get(f"/api/workspaces/{report['workspace_id']}")).json()
    assert workspace["default_model"] is None
    assert workspace["instructions"] == "Parle des lamas."
    persona = (await other_user_client.get("/api/personas")).json()[0]
    assert persona["model"] == "fake-echo" and persona["available"] is False
    await app.state.documents.idle()


async def test_a_file_cannot_make_tools_run_without_asking(user_client, full):
    files = unpacked(await archive_of(user_client, full))
    manifest = json.loads(files[MANIFEST])
    manifest["workspace"]["tool_modes"] = {"calculator": "auto", "web": "forbidden"}
    manifest["personas"][0]["tool_modes"] = {"calculator": "auto"}
    files[MANIFEST] = json.dumps(manifest).encode()
    report = (await send_import(user_client, packed(files))).json()
    assert len(report["warnings"]) == 1 and "automatique" in report["warnings"][0]
    workspace = (await user_client.get(f"/api/workspaces/{report['workspace_id']}")).json()
    assert workspace["tool_modes"] == {"web": "forbidden"}
    personas = (await user_client.get("/api/personas")).json()
    assert [p["tool_modes"] for p in personas if p["workspace_id"]] == [{}]


async def test_the_export_waits_for_the_documents_and_is_private(
    user_client, other_user_client, db_session, full
):
    assert (await other_user_client.get(f"/api/workspaces/{full}/export")).status_code == 404
    db_session.add(
        Document(
            user_id=1,
            workspace_id=db_session.exec(
                select(Workspace.id).where(Workspace.public_id == full)
            ).one(),
            name="lent.pdf",
            hash="0" * 64,
            storage_name="lent",
        )
    )
    db_session.commit()
    response = await user_client.get(f"/api/workspaces/{full}/export")
    assert response.status_code == 409 and "en cours de lecture" in response.json()["detail"]
    assert not list(get_settings().data_dir.glob(".llamatch-*"))


def manifest_with(files: dict, apply) -> None:
    manifest = json.loads(files[MANIFEST])
    apply(manifest)
    files[MANIFEST] = json.dumps(manifest).encode()


def broken_conversation(files: dict) -> None:
    data = json.loads(files["conversations/0001.json"])
    data["messages"][3]["parent_id"] = 999
    # The second one is read after the first, whose files are then already written aside.
    files["conversations/0002.json"] = json.dumps(data).encode()


TRAPS = {
    "parent folder": lambda f: f.update({"../evil.txt": b"x"}),
    "deep parent folder": lambda f: f.update({"documents/../../evil.txt": b"x"}),
    "windows parent folder": lambda f: f.update({"documents\\..\\..\\evil.txt": b"x"}),
    "absolute": lambda f: f.update({"/etc/evil": b"x"}),
    "drive": lambda f: f.update({"C:/evil": b"x"}),
    "no manifest": lambda f: f.pop(MANIFEST),
    "missing conversation": lambda f: f.pop("conversations/0002.json"),
    "missing document": lambda f: f.pop("documents/0001.txt"),
    "picture that is not one": lambda f: f.update({"personas/0001.webp": b"<svg/>"}),
    "broken conversation": broken_conversation,
    "future version": lambda f: manifest_with(f, change("llamatch_workspace_version", 2)),
    "unknown field": lambda f: manifest_with(f, change("workspace.api_key", "x")),
    "wrong mode": lambda f: manifest_with(f, change("workspace.tool_modes", {"a": "always"})),
    "page that is not one": lambda f: manifest_with(f, change("documents.0.url", "file:///etc")),
}


@pytest.mark.parametrize("name", TRAPS)
async def test_a_trapped_or_damaged_archive_is_refused_whole(user_client, db_session, full, name):
    files = unpacked(await archive_of(user_client, full))
    TRAPS[name](files)
    before = everything(db_session)
    response = await send_import(user_client, packed(files))
    assert response.status_code == 422, response.text
    assert everything(db_session) == before
    assert not (get_settings().data_dir.parent / "evil.txt").exists()


async def test_a_cut_or_altered_archive_is_refused(user_client, db_session, full):
    archive = await archive_of(user_client, full)
    before = everything(db_session)
    middle = len(archive) // 3
    altered = archive[:middle] + bytes(b ^ 0xFF for b in archive[middle : middle + 40])
    for content in (archive[: len(archive) // 2], altered + archive[middle + 40 :]):
        response = await send_import(user_client, content)
        assert response.status_code == 422, response.text
    assert everything(db_session) == before


async def test_an_archive_that_grows_too_much_is_refused(user_client, monkeypatch):
    monkeypatch.setenv("LLAMATCH_MAX_IMPORT_MB", "1")
    get_settings.cache_clear()
    bomb = packed({MANIFEST: b" " * (2 * 1024 * 1024)})
    assert len(bomb) < 10_000
    response = await send_import(user_client, bomb)
    assert response.status_code == 422 and "trop grosse" in response.json()["detail"]
    many = packed({MANIFEST: b"{}", **{f"documents/{n}": b" " * 1_000_000 for n in range(6)}})
    assert (await send_import(user_client, many)).status_code == 422
    assert (await send_import(user_client, b"x" * (1024 * 1024 + 1))).status_code == 413


async def test_a_failure_while_saving_takes_everything_back(
    user_client, db_session, full, monkeypatch
):
    from llamatch import imports

    archive = await archive_of(user_client, full)
    before = everything(db_session)
    place = imports.NewFiles.place

    def fail(self):
        place(self)
        raise OSError("disk full")

    monkeypatch.setattr(imports.NewFiles, "place", fail)
    with pytest.raises(OSError, match="disk full"):
        await send_import(user_client, archive)
    assert everything(db_session) == before


async def test_work_folders_left_by_a_stop_are_removed(data_dir):
    from llamatch.imports import WORK_PREFIX, remove_old_work_folders

    left = get_settings().data_dir / f"{WORK_PREFIX}abc"
    left.mkdir(parents=True)
    (left / "upload").write_bytes(b"x")
    remove_old_work_folders()
    assert not left.exists()


def test_ids_inside_longer_words_are_left_alone():
    from llamatch.imports import ARTIFACT_ID

    found = re.findall(ARTIFACT_ID, "art_a1b2c3, [[artifact:art_b:v1]] start_x art_A1 part_abc")
    assert found == ["art_a1b2c3", "art_b"]
