"""PDF (pypdf), Word .docx (python-docx) and PowerPoint .pptx (python-pptx) documents.

Recognised from their content: "%PDF-" for PDF; for Word and PowerPoint, a ZIP archive holding
word/document.xml or ppt/presentation.xml. The libraries are imported only when used, so a
server started before they were installed keeps working until it is restarted.

The text keeps a light Markdown shape (headings, lists, tables, page and slide numbers) so the
model sees how the document is organised."""

import io
import zipfile

from llamatch.i18n import t

PDF = "application/pdf"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
DOCUMENT_TYPES = (PDF, DOCX, PPTX)
EXTENSIONS = {PDF: "pdf", DOCX: "docx", PPTX: "pptx"}

# A Word or PowerPoint file is a ZIP archive: refuse archives that would unpack to more than
# this (a "zip bomb" would fill the memory).
MAX_UNPACKED_BYTES = 200 * 1024 * 1024
MAX_PDF_PAGES = 2000


class ExtractionError(ValueError):
    """The file is of a known kind but its text cannot be read (message shown in French)."""


def document_type(data: bytes) -> str | None:
    """PDF, DOCX or PPTX media type from the file's content; None for anything else. Old Office
    files (.doc, .ppt, .xls) get a clear refusal."""
    if data.startswith(b"%PDF-"):
        return PDF
    if data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        raise ExtractionError(t("documents.old_office"))
    if not data.startswith(b"PK\x03\x04"):
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
    except (zipfile.BadZipFile, ValueError):
        return None
    names = {entry.filename for entry in entries}
    kind = (
        DOCX if "word/document.xml" in names else PPTX if "ppt/presentation.xml" in names else None
    )
    if kind and sum(entry.file_size for entry in entries) > MAX_UNPACKED_BYTES:
        raise ExtractionError(t("documents.too_big"))
    return kind


def extract_document(data: bytes, mime_type: str) -> str:
    text = {PDF: _pdf, DOCX: _docx, PPTX: _pptx}[mime_type](data).strip()
    if not text:
        raise ExtractionError(
            t("documents.scanned_pdf") if mime_type == PDF else t("documents.no_text")
        )
    return text


# --- PDF ------------------------------------------------------------------------------


def _pdf(data: bytes) -> str:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and not reader.decrypt(""):
            raise ExtractionError(t("documents.pdf_password"))
        pages = []
        for number, page in enumerate(reader.pages, start=1):
            if number > MAX_PDF_PAGES:
                pages.append(f"[… pages suivantes non lues : plus de {MAX_PDF_PAGES} pages]")
                break
            text = (page.extract_text() or "").strip()
            if text:
                pages.append(f"--- Page {number} ---\n{text}")
    except ExtractionError:
        raise
    except (PyPdfError, ValueError, KeyError, TypeError, AttributeError, OSError) as exc:
        raise ExtractionError(t("documents.pdf_broken")) from exc
    return "\n\n".join(pages)


# --- Word -------------------------------------------------------------------------------


def _docx(data: bytes) -> str:
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        document = Document(io.BytesIO(data))
        blocks: list[str] = []
        for child in document.element.body.iterchildren():
            tag = child.tag.rsplit("}", 1)[-1]
            if tag == "p":
                line = _paragraph(Paragraph(child, document))
                if line:
                    blocks.append(line)
            elif tag == "tbl":
                rows = [[cell.text for cell in row.cells] for row in Table(child, document).rows]
                if rows:
                    blocks.append(_table(rows))
    except Exception as exc:  # python-docx raises many kinds of errors on broken files
        raise ExtractionError(t("documents.word_broken")) from exc
    return "\n\n".join(blocks)


def _paragraph(paragraph) -> str:
    text = paragraph.text.strip()
    if not text:
        return ""
    style = (paragraph.style.name if paragraph.style is not None else "").lower()
    if style == "title":
        return f"# {text}"
    if style.startswith("heading"):
        level = style.removeprefix("heading").strip()
        return f"{'#' * min(int(level) if level.isdigit() else 1, 6)} {text}"
    if "list" in style:
        return f"- {text}"
    return text


def _table(rows: list[list[str]]) -> str:
    def line(cells: list[str]) -> str:
        return (
            "| "
            + " | ".join(c.replace("\n", " ").replace("|", "\\|").strip() for c in cells)
            + " |"
        )

    width = max(len(row) for row in rows)
    rows = [row + [""] * (width - len(row)) for row in rows]
    return "\n".join([line(rows[0]), "|" + " --- |" * width, *(line(row) for row in rows[1:])])


# --- PowerPoint ---------------------------------------------------------------------------


def _pptx(data: bytes) -> str:
    from pptx import Presentation

    try:
        presentation = Presentation(io.BytesIO(data))
        slides: list[str] = []
        for number, slide in enumerate(presentation.slides, start=1):
            parts = [text for shape in slide.shapes for text in _shape_texts(shape)]
            if slide.has_notes_slide:
                notes = slide.notes_slide.notes_text_frame
                if notes is not None and notes.text.strip():
                    parts.append(f"Notes : {notes.text.strip()}")
            if parts:
                slides.append(f"--- Diapositive {number} ---\n" + "\n".join(parts))
    except Exception as exc:  # python-pptx raises many kinds of errors on broken files
        raise ExtractionError(t("documents.powerpoint_broken")) from exc
    return "\n\n".join(slides)


def _shape_texts(shape) -> list[str]:
    if shape.shape_type is not None and getattr(shape, "shapes", None) is not None:  # group
        return [text for inner in shape.shapes for text in _shape_texts(inner)]
    if getattr(shape, "has_table", False) and shape.has_table:
        rows = [[cell.text for cell in row.cells] for row in shape.table.rows]
        return [_table(rows)] if rows else []
    if getattr(shape, "has_text_frame", False) and shape.has_text_frame:
        lines = [p.text.strip() for p in shape.text_frame.paragraphs if p.text.strip()]
        return ["\n".join(lines)] if lines else []
    return []
