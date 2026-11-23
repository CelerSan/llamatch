"""Step 29b: text and source code files sent with a message."""

import json
import re

import pytest
from jsonschema import Draft202012Validator

from llamatch.attached_files import AttachedText, file_block, files_budget, fit, with_files
from llamatch.extraction import ExtractionError, estimate_tokens, extract
from llamatch.extraction.text import decode_text, type_of
from llamatch.llm.base import ModelInfo
from tests.test_attachments import PNG, b64, new_conversation, send, upload
from tests.test_chat import add_provider, parse_sse

CODE = 'def bonjour(nom):\n    return f"Bonjour {nom} !"\n'


# --- extraction ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("data", "text"),
    [
        ("héllo\n".encode(), "héllo\n"),
        (b"\xef\xbb\xbfh\xc3\xa9llo", "héllo"),  # UTF-8 with BOM
        ("héllo".encode("utf-16"), "héllo"),  # UTF-16 with BOM
        ("héllo".encode("utf-32"), "héllo"),
        ("Café à l'été".encode("cp1252"), "Café à l'été"),  # old Windows file
        (b"a\r\nb\rc\n", "a\nb\nc\n"),  # newlines normalised
        (b"col\tcol\x1b[1mgras\x1b[0m", "col\tcol\x1b[1mgras\x1b[0m"),  # tabs, colours of a log
    ],
)
def test_text_is_decoded_whatever_its_encoding(data, text):
    assert decode_text(data) == text


@pytest.mark.parametrize(
    "data",
    [
        PNG,
        b"MZ\x90\x00\x03\x00\x00\x00",  # a Windows program
        bytes(range(256)) * 4,
        b"PK\x03\x04\x14\x00\x06\x00" + bytes(200),  # a broken ZIP archive
    ],
)
def test_binary_files_are_not_text(data):
    assert extract(data, "fichier.txt") is None


def test_a_pdf_is_never_read_as_plain_text():
    assert decode_text(b"%PDF-1.4 simple") is not None  # looks like text…
    with pytest.raises(ExtractionError):  # …but is handled as a (broken) PDF
        extract(b"%PDF-1.4 simple", "fichier.txt")


def test_the_name_gives_the_type_and_the_code_language():
    assert type_of("main.py") == ("text/x-python", "python")
    assert type_of("App.TSX") == ("text/x-typescript", "tsx")
    assert type_of("notes.md") == ("text/markdown", "markdown")
    assert type_of("Dockerfile") == ("text/plain", "dockerfile")
    assert type_of("inconnu.xyz") == ("text/plain", "")
    assert type_of("sans-extension") == ("text/plain", "")
    found = extract(CODE.encode(), "salut.py")
    assert found is not None and found.text == CODE and found.mime_type == "text/x-python"


# --- what the model reads --------------------------------------------------------------


def test_each_file_is_a_code_block_before_the_question():
    files = [AttachedText("salut.py", CODE), AttachedText("notes.txt", "à lire")]
    assert with_files("Explique", files, [CODE, "à lire"]) == (
        f"Fichier joint : salut.py\n```python\n{CODE}\n```\n\n"
        "Fichier joint : notes.txt\n```\nà lire\n```\n\n"
        "Explique"
    )
    assert with_files("", files[1:], ["à lire"]) == "Fichier joint : notes.txt\n```\nà lire\n```"


def test_the_fence_is_longer_than_any_backticks_in_the_file():
    readme = "Exemple :\n```bash\nls\n```\net ````quatre````"
    assert file_block("README.md", readme) == (
        f"Fichier joint : README.md\n`````markdown\n{readme}\n`````"
    )


def test_files_that_fit_are_kept_whole():
    files = [AttachedText("a.txt", "a" * 400)]
    assert fit(files, None) == (["a" * 400], [])
    assert fit(files, 110) == (["a" * 400], [])  # 400 characters + the code block around


def test_space_is_shared_small_files_kept_whole():
    small, big, huge = "s" * 400, "b" * 40_000, "h" * 80_000
    files = [
        AttachedText("big.txt", big),
        AttachedText("small.txt", small),
        AttachedText("huge.txt", huge),
    ]
    texts, cuts = fit(files, 5_300)
    assert texts[1] == small
    kept_big, note = texts[0].split("\n[…")
    kept_huge = texts[2].split("\n[…")[0]
    assert kept_big == "b" * len(kept_big) and kept_huge == "h" * len(kept_huge)
    assert abs(len(kept_big) - len(kept_huge)) <= 1  # the same share for both
    assert "fichier tronqué pour tenir dans le contexte du modèle" in note
    assert [c.name for c in cuts] == ["big.txt", "huge.txt"]
    assert abs(cuts[0].kept_tokens - cuts[1].kept_tokens) <= 1
    assert (cuts[0].total_tokens, cuts[1].total_tokens) == (10_000, 20_000)
    sent = with_files("", files, texts)
    assert 5_000 <= estimate_tokens(sent) <= 5_300


def test_a_cut_ends_on_a_whole_line_when_it_can():
    lines = "".join(f"ligne {n:04d}\n" for n in range(1000))  # 11 characters each
    (text,), _ = fit([AttachedText("l.txt", lines)], 100)
    kept = text.split("\n[…")[0]
    assert re.fullmatch(r"(ligne \d{4}\n)*ligne \d{4}", kept)  # whole lines only
    assert 150 < len(kept) <= 400


def test_the_budget_keeps_room_for_the_answer():
    assert files_budget(None, None, 0) is None
    assert files_budget(65_536, None, 100) == 65_536 - 4096 - 100
    assert files_budget(8_000, None, 0) == 6_000  # a quarter for small contexts
    assert files_budget(8_000, 1_000, 500) == 6_500
    assert files_budget(1_000, 2_000, 0) == 0


# --- upload ----------------------------------------------------------------------------


async def test_a_code_file_is_accepted_and_stored_as_utf8(user_client):
    data = "# Café\nprint('été')\n".encode("cp1252")
    response = await upload(user_client, data, "script.py")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["mime_type"] == "text/x-python"
    assert body["filename"] == "script.py"
    stored = "# Café\nprint('été')\n".encode()
    assert body["size"] == len(stored)
    assert body["tokens"] == 6
    served = await user_client.get(f"/api/attachments/{body['id']}")
    assert served.headers["content-type"] == "text/plain; charset=utf-8"
    assert served.content == stored
    assert (await upload(user_client, PNG)).json()["tokens"] is None


async def test_html_is_text_and_never_a_page(user_client):
    page = b"<html><script>alert('x')</script></html>"
    body = (await upload(user_client, page, "page.html")).json()
    assert body["mime_type"] == "text/html"
    served = await user_client.get(f"/api/attachments/{body['id']}")
    assert served.headers["content-type"] == "text/plain; charset=utf-8"
    assert served.headers["x-content-type-options"] == "nosniff"


async def test_empty_text_is_refused(user_client):
    response = await upload(user_client, b"  \n\n ", "vide.txt")
    assert response.status_code == 422
    assert response.json()["detail"] == "Le fichier ne contient aucun texte."


# --- sending ---------------------------------------------------------------------------


async def test_the_text_reaches_the_model_with_the_question(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    file_id = (await upload(user_client, CODE.encode(), "salut.py")).json()["id"]
    response = await send(user_client, conversation, "Explique ce code", pid, [file_id])
    assert response.status_code == 200, response.text
    assert "files_truncated" not in [name for name, _ in parse_sse(response.text)]
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    assert sent == {
        "role": "user",
        "content": f"Fichier joint : salut.py\n```python\n{CODE}\n```\n\nExplique ce code",
    }
    # The stored question is only what the user typed; the file is a card in the history.
    body = (await user_client.get(f"/api/conversations/{conversation}")).json()
    assert body["messages"][0]["content"] == "Explique ce code"
    assert body["messages"][0]["attachments"][0]["mime_type"] == "text/x-python"
    # Sent again with the next messages.
    await send(user_client, conversation, "Et en Rust ?", pid)
    history = app.state.model_catalog.transport.chat_requests[-1]["messages"]
    assert history[0]["content"].startswith("Fichier joint : salut.py")
    assert history[-1]["content"] == "Et en Rust ?"


async def test_a_file_alone_and_a_file_with_an_image(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    note = (await upload(user_client, b"liste de courses", "courses.txt")).json()["id"]
    assert (await send(user_client, conversation, "", pid, [note])).status_code == 200
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    assert sent["content"] == "Fichier joint : courses.txt\n```\nliste de courses\n```"

    note = (await upload(user_client, b"legende", "legende.txt")).json()["id"]
    image = (await upload(user_client, PNG)).json()["id"]
    response = await send(user_client, conversation, "#image Et ça ?", pid, [note, image])
    text = "".join(d["text"] for n, d in parse_sse(response.text) if n == "content_delta")
    assert text == "Images reçues : 1 (image/png)."
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    stored = (await user_client.get(f"/api/attachments/{image}")).content
    assert sent["content"] == [
        {
            "type": "text",
            "text": "Fichier joint : legende.txt\n```\nlegende\n```\n\n#image Et ça ?",
        },
        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64(stored)}"}},
    ]


async def test_too_long_files_are_cut_and_the_interface_is_told(app, admin_client):
    pid = add_provider(app)
    await admin_client.put(
        "/api/admin/model-settings",
        json={"provider_id": pid, "model_id": "fake-echo", "max_context": 2_000},
    )
    conversation = await new_conversation(admin_client)
    big = "".join(f"ligne {n}\n" for n in range(5_000))  # ≈ 11 000 tokens
    file_id = (await upload(admin_client, big.encode(), "long.log")).json()["id"]
    response = await send(admin_client, conversation, "Résume", pid, [file_id])
    events = parse_sse(response.text)
    truncated = dict(events)["files_truncated"]
    assert truncated["max_context"] == 2_000
    [cut] = truncated["files"]
    assert cut["name"] == "long.log" and cut["total_tokens"] == estimate_tokens(big)
    assert 0 < cut["kept_tokens"] < 1_500  # 2000 − 500 for the answer − the question
    end = dict(events)["assistant_end"]
    assert end["metadata"]["truncated_files"] == truncated["files"]
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]["content"]
    assert "fichier tronqué pour tenir dans le contexte du modèle" in sent
    assert sent.endswith("Résume")
    assert estimate_tokens(sent) <= 1_500


async def test_the_context_announced_by_the_server_is_used(app, user_client):
    pid = add_provider(app)
    app.state.model_catalog.remember(pid, [ModelInfo("fake-echo", context_length=1_000)])
    conversation = await new_conversation(user_client)
    file_id = (await upload(user_client, b"x" * 20_000, "x.txt")).json()["id"]
    response = await send(user_client, conversation, "", pid, [file_id])
    truncated = dict(parse_sse(response.text))["files_truncated"]
    assert truncated["max_context"] == 1_000
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    assert 650 <= truncated["files"][0]["kept_tokens"] < 750  # 1000 − a quarter for the answer
    assert estimate_tokens(sent["content"]) <= 750


async def test_more_than_eight_files_are_refused(app, user_client):
    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    ids = [(await upload(user_client, b"note", f"n{i}.txt")).json()["id"] for i in range(9)]
    response = await send(user_client, conversation, "trop", pid, ids)
    assert response.status_code == 422
    assert "8 fichiers au maximum par message." in response.json()["detail"][0]["msg"]


# --- export ------------------------------------------------------------------------------


async def test_text_files_are_exported(app, user_client):
    from pathlib import Path

    pid = add_provider(app)
    conversation = await new_conversation(user_client)
    file_id = (await upload(user_client, CODE.encode(), "salut.py")).json()["id"]
    await send(user_client, conversation, "Explique", pid, [file_id])
    exported = (await user_client.get(f"/api/conversations/{conversation}/export")).json()
    schema_path = Path(__file__).parents[1] / "llamatch/schemas/export-v3.schema.json"
    Draft202012Validator(json.loads(schema_path.read_text())).validate(exported)
    [attachment] = exported["messages"][0]["attachments"]
    assert attachment["mime_type"] == "text/x-python"
    assert attachment["data_base64"] == b64(CODE.encode())
    markdown = (await user_client.get(f"/api/conversations/{conversation}/export?format=md")).text
    assert "_(fichier joint : salut.py)_" in markdown
