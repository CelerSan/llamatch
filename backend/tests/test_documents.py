"""Step 29c: PDF, Word (.docx) and PowerPoint (.pptx) documents sent with a message."""

import io
import zipfile

import pytest

from llamatch.attachments import remove_unused_files, uploads_dir
from llamatch.extraction import ExtractionError, extract
from llamatch.extraction.documents import DOCX, PDF, PPTX
from tests.test_attachments import b64, new_conversation, send, upload
from tests.test_chat import add_provider, parse_sse

# --- real little documents ------------------------------------------------------------------


def make_pdf(pages: list[str], encrypt: str | None = None) -> bytes:
    """A real PDF, one line of text per page (Helvetica), written by hand: pypdf reads PDFs
    but does not write text."""
    objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""]  # pages tree filled in below
    font = 3
    objects.append("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    kids = []
    for text in pages:
        escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET"
        objects.append(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream")
        content = len(objects)
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {content} 0 R"
            f" /Resources << /Font << /F1 {font} 0 R >> >> >>"
        )
        kids.append(f"{len(objects)} 0 R")
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(out.tell())
        out.write(f"{number} 0 obj\n{body}\nendobj\n".encode("latin-1"))
    xref = out.tell()
    out.write(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        out.write(f"{offset:010d} 00000 n \n".encode())
    out.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    )
    data = out.getvalue()
    if encrypt is None:
        return data
    from pypdf import PdfReader, PdfWriter

    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(data)))
    writer.encrypt(user_password=encrypt, algorithm="AES-128")
    encrypted = io.BytesIO()
    writer.write(encrypted)
    return encrypted.getvalue()


def make_docx() -> bytes:
    from docx import Document

    document = Document()
    document.add_heading("Rapport annuel", level=1)
    document.add_paragraph("Le chiffre d'affaires a augmenté.")
    document.add_heading("Détails", level=2)
    document.add_paragraph("premier point", style="List Bullet")
    table = document.add_table(rows=2, cols=2)
    for r, row in enumerate([("Année", "Total"), ("2026", "42 | €")]):
        for c, value in enumerate(row):
            table.cell(r, c).text = value
    document.add_paragraph("Fin du rapport.")
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()


def make_pptx() -> bytes:
    from pptx import Presentation
    from pptx.util import Inches

    presentation = Presentation()
    first = presentation.slides.add_slide(presentation.slide_layouts[1])
    first.shapes.title.text = "Lancement du projet"
    first.placeholders[1].text = "Objectif : un lama heureux"
    first.notes_slide.notes_text_frame.text = "Parler lentement."
    second = presentation.slides.add_slide(presentation.slide_layouts[5])
    second.shapes.title.text = "Budget"
    table = second.shapes.add_table(2, 2, Inches(1), Inches(2), Inches(4), Inches(1)).table
    for r, row in enumerate([("Poste", "Coût"), ("Foin", "12")]):
        for c, value in enumerate(row):
            table.cell(r, c).text = value
    presentation.slides.add_slide(presentation.slide_layouts[6])  # blank: skipped
    out = io.BytesIO()
    presentation.save(out)
    return out.getvalue()


# --- extraction ------------------------------------------------------------------------------


def test_pdf_text_page_by_page():
    found = extract(make_pdf(["Bonjour le lama", "", "Page (trois)"]), "x.bin")
    assert found is not None and found.mime_type == PDF and found.document
    assert found.text == "--- Page 1 ---\nBonjour le lama\n\n--- Page 3 ---\nPage (trois)"


def test_word_keeps_headings_lists_and_tables():
    found = extract(make_docx(), "rapport.docx")
    assert found is not None and found.mime_type == DOCX
    assert found.text == (
        "# Rapport annuel\n\n"
        "Le chiffre d'affaires a augmenté.\n\n"
        "## Détails\n\n"
        "- premier point\n\n"
        "| Année | Total |\n| --- | --- |\n| 2026 | 42 \\| € |\n\n"
        "Fin du rapport."
    )


def test_powerpoint_slides_tables_and_notes():
    found = extract(make_pptx(), "projet.pptx")
    assert found is not None and found.mime_type == PPTX
    assert found.text == (
        "--- Diapositive 1 ---\nLancement du projet\nObjectif : un lama heureux\n"
        "Notes : Parler lentement.\n\n"
        "--- Diapositive 2 ---\nBudget\n| Poste | Coût |\n| --- | --- |\n| Foin | 12 |"
    )


@pytest.mark.parametrize(
    ("data", "message"),
    [
        (make_pdf(["secret"], encrypt="motdepasse"), "Ce PDF est protégé par un mot de passe."),
        (make_pdf([""]), "Ce PDF ne contient pas de texte lisible (document scanné ?)."),
        (b"%PDF-1.7\nn'importe quoi", "Le PDF est abîmé ou illisible."),
        (
            b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + bytes(500),
            "Ancien format Office (.doc, .ppt, .xls)",
        ),
    ],
)
def test_unreadable_documents_are_explained(data, message):
    with pytest.raises(ExtractionError) as error:
        extract(data, "doc.pdf")
    assert str(error.value).startswith(message)


def test_a_pdf_with_an_empty_password_is_read():
    found = extract(make_pdf(["ouvert"], encrypt=""), "x.pdf")
    assert found is not None and "ouvert" in found.text


def test_other_zip_files_and_bombs():
    plain_zip = io.BytesIO()
    with zipfile.ZipFile(plain_zip, "w") as archive:
        archive.writestr("notes.txt", "rien")
    assert extract(plain_zip.getvalue(), "archive.zip") is None

    bomb = io.BytesIO()
    with zipfile.ZipFile(bomb, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", b"\0" * (201 * 1024 * 1024))
    with pytest.raises(ExtractionError, match="trop volumineux une fois décompressé"):
        extract(bomb.getvalue(), "bombe.docx")

    broken = io.BytesIO()
    with zipfile.ZipFile(broken, "w") as archive:
        archive.writestr("word/document.xml", "<pas du Word>")
    with pytest.raises(ExtractionError, match="Le document Word est abîmé ou illisible."):
        extract(broken.getvalue(), "casse.docx")


# --- upload, sending, serving -------------------------------------------------------------------


async def test_a_pdf_is_kept_with_its_text_and_reaches_the_model(app, user_client):
    pid = add_provider(app)
    pdf = make_pdf(["Le lama mange du foin."])
    response = await upload(user_client, pdf, "notes du lama.pdf")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["mime_type"] == PDF and body["size"] == len(pdf)
    text = "--- Page 1 ---\nLe lama mange du foin."
    assert body["tokens"] == -(-len(text.encode()) // 4)

    served = await user_client.get(f"/api/attachments/{body['id']}")
    assert served.content == pdf  # the original file
    assert served.headers["content-type"] == PDF
    assert served.headers["content-disposition"].startswith("inline")

    conversation = await new_conversation(user_client)
    await send(user_client, conversation, "Que mange-t-il ?", pid, [body["id"]])
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]
    assert (
        sent["content"]
        == f"Fichier joint : notes du lama.pdf\n```\n{text}\n```\n\nQue mange-t-il ?"
    )


@pytest.mark.parametrize(
    ("make", "name", "mime"), [(make_docx, "r.docx", DOCX), (make_pptx, "p.pptx", PPTX)]
)
async def test_word_and_powerpoint_are_downloaded_and_read(app, user_client, make, name, mime):
    pid = add_provider(app)
    data = make()
    body = (await upload(user_client, data, name)).json()
    assert body["mime_type"] == mime
    served = await user_client.get(f"/api/attachments/{body['id']}")
    assert served.headers["content-type"] == mime
    assert served.headers["content-disposition"] == f'attachment; filename="{name}"'
    assert served.content == data
    conversation = await new_conversation(user_client)
    response = await send(user_client, conversation, "Résume", pid, [body["id"]])
    assert "files_truncated" not in dict(parse_sse(response.text))
    sent = app.state.model_catalog.transport.chat_requests[-1]["messages"][-1]["content"]
    assert sent.startswith(f"Fichier joint : {name}\n```\n")
    assert ("Rapport annuel" if mime == DOCX else "Lancement du projet") in sent


async def test_refusals_are_explained_on_upload(user_client):
    response = await upload(user_client, make_pdf(["x"], encrypt="secret"), "secret.pdf")
    assert response.status_code == 422
    assert response.json()["detail"] == "Ce PDF est protégé par un mot de passe."
    response = await upload(user_client, b"PK\x03\x04" + bytes(30), "faux.xlsx")
    assert response.status_code == 422
    assert "PDF, Word (.docx), PowerPoint (.pptx)" in response.json()["detail"]


async def test_the_extracted_text_is_removed_with_the_document(app, user_client, db_session):
    from sqlmodel import select

    from llamatch.models import Attachment

    body = (await upload(user_client, make_docx(), "r.docx")).json()
    folder = uploads_dir()
    files = sorted(p.name for p in folder.rglob("*") if p.is_file())
    assert len(files) == 2 and files[1] == files[0] + ".txt"
    assert remove_unused_files(db_session) == 0  # still used: both kept
    db_session.delete(db_session.exec(select(Attachment).where(Attachment.id == body["id"])).one())
    db_session.commit()
    assert remove_unused_files(db_session) == 2
    assert not [p for p in folder.rglob("*") if p.is_file()]


async def test_documents_are_exported_whole(app, user_client):
    pid = add_provider(app)
    pdf = make_pdf(["Exporté"])
    file_id = (await upload(user_client, pdf, "doc.pdf")).json()["id"]
    conversation = await new_conversation(user_client)
    await send(user_client, conversation, "Lis", pid, [file_id])
    exported = (await user_client.get(f"/api/conversations/{conversation}/export")).json()
    [attachment] = exported["messages"][0]["attachments"]
    assert attachment["mime_type"] == PDF and attachment["data_base64"] == b64(pdf)
