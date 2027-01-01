"""Files sent with messages: images (vision), text and source code files (29b), PDF, Word and
PowerPoint documents (29c), audio recordings (29d), videos (29e). The text of non-image files
is added to the message sent to the model (see llamatch/extraction/ and
llamatch/attached_files.py).

Documents, recordings and videos keep their original file; what Llamatch draws from it is
stored beside it, so it is read only once: "<storage name>.txt" (extracted text or
transcription) and, for videos, "<storage name>.frame-NN.jpg" (still images) with
"<storage name>.frames.json" (their times). These files live and die with the original.

Files are stored in data/uploads/<user_id>/<random name>. Their type is checked from their
content (never from the name or what the browser says). A file is deleted once no attachment
refers to it any more (conversation or account deleted, upload never sent).
"""

import base64
import binascii
import io
import json
import logging
import secrets
from datetime import timedelta
from pathlib import Path

from sqlmodel import Session, col, delete, select

from llamatch.config import get_settings
from llamatch.extraction import EXTENSIONS, ExtractionError, extract
from llamatch.i18n import t
from llamatch.models import Attachment, utc_now
from llamatch.video import (
    VIDEO_TYPES,
    Frame,
    Probe,
    VideoError,
    detect_container,
    extract_frames,
    probe,
)

logger = logging.getLogger(__name__)

ALLOWED = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}
TEXT_SUFFIX = ".txt"  # extracted text of a document, beside the original
AUDIO = {
    "audio/wav": "wav",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/mp4": "m4a",
    "audio/webm": "webm",  # a WebM / Matroska file without pictures (voice recordings)
}
# An upload that was never sent with a message is forgotten after this delay.
UNSENT_LIFETIME = timedelta(hours=24)


class AttachmentError(ValueError):
    """The file cannot be accepted; the message is shown to the user (French)."""


def uploads_dir() -> Path:
    return get_settings().data_dir / "uploads"


def detect_mime(data: bytes) -> str | None:
    """The image type from the file's first bytes (its "signature")."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def detect_audio(data: bytes) -> str | None:
    """The audio type from the file's first bytes. MP4 and WebM files that may hold a video
    are left to step 29e (only M4A audio is recognised here)."""
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "audio/wav"
    if data.startswith(b"ID3") or (len(data) > 1 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0):
        return "audio/mpeg"
    if data.startswith(b"OggS"):
        return "audio/ogg"
    if data.startswith(b"fLaC"):
        return "audio/flac"
    if data[4:8] == b"ftyp" and data[8:12] in (b"M4A ", b"M4B "):
        return "audio/mp4"
    return None


def clean_image(data: bytes, mime: str) -> bytes:
    """Decodes the image (refused if it cannot be), applies its orientation then removes its
    metadata (EXIF, GPS position, comments…), and reduces it when its longest side is over
    `max_image_side`. Animated GIFs are only checked. Pillow is imported here so that a
    running server without it keeps working until it is restarted."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            if mime == "image/gif":
                return data
            image = ImageOps.exif_transpose(image)
            limit = get_settings().max_image_side
            if max(image.size) > limit:
                image.thumbnail((limit, limit), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            icc = image.info.get("icc_profile")  # colours, not personal data
            if mime == "image/jpeg":
                if image.mode not in ("RGB", "L"):
                    image = image.convert("RGB")
                image.save(out, "JPEG", quality=90, optimize=True, icc_profile=icc)
            elif mime == "image/webp":
                image.save(out, "WEBP", quality=90, icc_profile=icc)
            else:
                image.save(out, "PNG", optimize=True, icc_profile=icc)
            return out.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise AttachmentError(t("attachments.image_broken")) from exc


def check_image(data: bytes) -> None:
    """Refuses an image that cannot be decoded."""
    from PIL import Image, UnidentifiedImageError

    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise AttachmentError(t("attachments.image_broken")) from exc


def _frame_files(frames: list[Frame], found: Probe | None) -> dict[str, bytes]:
    """What is kept beside a video: its still images, and when they were taken."""
    if not frames:
        return {}
    info = {
        "frames": [round(frame.seconds, 3) for frame in frames],
        "duration": found.duration if found else None,
        "width": found.width if found else None,
        "height": found.height if found else None,
    }
    pictures = {f".frame-{n:02d}.jpg": frame.jpeg for n, frame in enumerate(frames, start=1)}
    return {**pictures, ".frames.json": json.dumps(info).encode()}


def clean_filename(name: str) -> str:
    name = Path(name.replace("\\", "/")).name.strip()  # no folders, ever
    name = "".join(ch for ch in name if ch.isprintable())
    return name[:200] or "fichier"


def decode(data_base64: str) -> bytes:
    if "," in data_base64 and data_base64.startswith("data:"):
        data_base64 = data_base64.split(",", 1)[1]  # a data URL: keep the data
    try:
        return base64.b64decode(data_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AttachmentError(t("attachments.unreadable")) from exc


def check_size(data: bytes) -> None:
    limit = get_settings().max_upload_mb
    if len(data) > limit * 1024 * 1024:
        raise AttachmentError(t("attachments.too_big", max=limit))
    if not data:
        raise AttachmentError(t("attachments.empty"))


def store(
    db: Session,
    user_id: int,
    filename: str,
    data: bytes,
    transcript: str | None = None,
    video: tuple[str, list[Frame], Probe | None] | None = None,
) -> Attachment:
    """Checks and saves an uploaded file (not yet linked to a message): an image, cleaned; a
    text / code file, saved as UTF-8 text; a document, saved as is with its text beside; or
    an audio recording, saved as is with its `transcript` beside (None: not transcribed); or
    a video (`video`: its type, still images and what probe() found, read beforehand), with
    its images and the transcript of its sound."""
    check_size(data)
    filename = clean_filename(filename)
    mime = detect_mime(data)
    document_text: str | None = None
    frames: list[Frame] = []
    found: Probe | None = None
    if video is not None:  # a video, or a video file holding only sound
        (mime, frames, found), document_text = video, transcript
        extension = VIDEO_TYPES.get(mime) or AUDIO[mime]
    elif mime is None and (audio := detect_audio(data)) is not None:
        mime, extension, document_text = audio, AUDIO[audio], transcript
    elif mime is not None:
        data = clean_image(data, mime)
        extension = ALLOWED[mime]
    else:
        try:
            extracted = extract(data, filename)
        except ExtractionError as exc:
            raise AttachmentError(str(exc)) from exc
        if extracted is None:
            raise AttachmentError(t("attachments.not_supported"))
        if not extracted.text.strip():
            raise AttachmentError(t("attachments.no_text"))
        mime = extracted.mime_type
        if extracted.document:
            extension, document_text = EXTENSIONS[mime], extracted.text
        else:
            data, extension = extracted.text.encode("utf-8"), "txt"
    folder = uploads_dir() / str(user_id)
    folder.mkdir(parents=True, exist_ok=True)
    storage_name = f"{secrets.token_hex(16)}.{extension}"
    (folder / storage_name).write_bytes(data)
    if document_text is not None:
        (folder / f"{storage_name}{TEXT_SUFFIX}").write_text(document_text, encoding="utf-8")
    for suffix, content in _frame_files(frames, found).items():
        (folder / f"{storage_name}{suffix}").write_bytes(content)
    attachment = Attachment(
        user_id=user_id,
        filename=filename,
        mime_type=mime,
        size=len(data),
        storage_name=storage_name,
    )
    db.add(attachment)
    db.commit()
    db.refresh(attachment)
    return attachment


def restored_attachment(
    user_id: int, filename: str, data: bytes, transcript: str | None, frame_count: int
) -> tuple[Attachment, dict[str, bytes]]:
    """A file of an export (step 66), checked like an upload but kept as it is: it was already
    cleaned when it was first sent. Returns the attachment and its files, both still to be saved
    (name in the user's folder: content). `transcript`: what was said in it, when known."""
    check_size(data)
    filename = clean_filename(filename)
    beside: dict[str, bytes] = {}
    container = detect_container(data) if detect_mime(data) is None else None
    if (mime := detect_mime(data)) is not None:
        check_image(data)
        extension = ALLOWED[mime]
    elif container is not None or (mime := detect_audio(data)) is not None:
        if container is not None:
            try:
                found = probe(data)
                if found.has_video:
                    mime = container
                    beside = _frame_files(extract_frames(data, frame_count), found)
                else:
                    webm = container in ("video/webm", "video/x-matroska")
                    mime = "audio/webm" if webm else "audio/mp4"
            except VideoError as exc:
                raise AttachmentError(str(exc)) from exc
        extension = VIDEO_TYPES.get(mime) or AUDIO[mime]
        if transcript is not None:
            beside[TEXT_SUFFIX] = transcript.encode()
    else:
        try:
            extracted = extract(data, filename)
        except ExtractionError as exc:
            raise AttachmentError(str(exc)) from exc
        if extracted is None:
            raise AttachmentError(t("attachments.not_supported"))
        mime = extracted.mime_type
        if extracted.document:
            extension, beside[TEXT_SUFFIX] = EXTENSIONS[mime], extracted.text.encode()
        else:
            data, extension = extracted.text.encode(), "txt"
    storage_name = f"{secrets.token_hex(16)}.{extension}"
    attachment = Attachment(
        user_id=user_id,
        filename=filename,
        mime_type=mime,
        size=len(data),
        storage_name=storage_name,
    )
    return attachment, {
        storage_name: data,
        **{f"{storage_name}{suffix}": content for suffix, content in beside.items()},
    }


def is_image(attachment: Attachment) -> bool:
    return attachment.mime_type in ALLOWED


def is_document(attachment: Attachment) -> bool:
    return attachment.mime_type in EXTENSIONS


def is_audio(attachment: Attachment) -> bool:
    return attachment.mime_type in AUDIO


def is_video(attachment: Attachment) -> bool:
    return attachment.mime_type in VIDEO_TYPES


def video_info(attachment: Attachment) -> dict:
    """What was read from a video when it was sent: "frames" (times of the still images, in
    seconds), "duration" (seconds), "width" and "height" (pixels). Empty when unknown."""
    if not is_video(attachment):
        return {}
    path = file_path(attachment)
    try:
        info = json.loads(path.with_name(path.name + ".frames.json").read_text())
    except (OSError, ValueError):
        return {}
    return {"frames": info} if isinstance(info, list) else info  # list: before step 29f


def frames_of(attachment: Attachment) -> list[tuple[float, Path]]:
    """The still images kept from a video, with their time in seconds (empty otherwise)."""
    times = video_info(attachment).get("frames") or []
    path = file_path(attachment)
    found = []
    for number, seconds in enumerate(times, start=1):
        frame = path.with_name(f"{path.name}.frame-{number:02d}.jpg")
        if frame.is_file():
            found.append((float(seconds), frame))
    return found


def frame_data_url(path: Path) -> str:
    return f"data:image/jpeg;base64,{base64.b64encode(path.read_bytes()).decode()}"


def video_part(attachment: Attachment) -> dict | None:
    """The video itself (OpenAI-style video_url, as llama.cpp reads it), for models that see
    videos. Only MP4, the format checked with a real server; other videos go as images."""
    if attachment.mime_type != "video/mp4" or (data := file_base64(attachment)) is None:
        return None
    return {"type": "video_url", "video_url": {"url": f"data:video/mp4;base64,{data}"}}


def text_path(attachment: Attachment) -> Path | None:
    """Where the text sent to the model is: the file itself for text and code, the extracted
    text (or transcription) beside it for documents and recordings, None for images."""
    if is_image(attachment):
        return None
    path = file_path(attachment)
    if is_document(attachment) or is_audio(attachment) or is_video(attachment):
        return path.with_name(path.name + TEXT_SUFFIX)
    return path


def text_of(attachment: Attachment) -> str | None:
    """The text of a text, code or document attachment (None for an image, or if the file is
    gone)."""
    path = text_path(attachment)
    if path is None:
        return None
    if (is_audio(attachment) or is_video(attachment)) and not path.is_file():
        return None  # not transcribed (transcription off, or no speech)
    try:
        return path.read_bytes().decode("utf-8", errors="replace")
    except OSError:
        logger.warning("Missing upload file for attachment %s", attachment.id)
        return None


def text_size(attachment: Attachment) -> int | None:
    """Size in bytes of the text sent to the model (None for images or a missing file)."""
    path = text_path(attachment)
    try:
        return path.stat().st_size if path is not None else None
    except OSError:
        return None


def file_path(attachment: Attachment) -> Path:
    return uploads_dir() / str(attachment.user_id) / attachment.storage_name


def file_base64(attachment: Attachment) -> str | None:
    """The stored file in base64 (export), or None if it is gone."""
    try:
        return base64.b64encode(file_path(attachment).read_bytes()).decode()
    except OSError:
        logger.warning("Missing upload file for attachment %s", attachment.id)
        return None


def audio_part(attachment: Attachment) -> dict | None:
    """The recording in the OpenAI format (input_audio), for models that hear audio. That
    format only knows WAV and MP3: other recordings are sent as their transcription only."""
    formats = {"audio/wav": "wav", "audio/mpeg": "mp3"}
    if attachment.mime_type not in formats or (data := file_base64(attachment)) is None:
        return None
    return {
        "type": "input_audio",
        "input_audio": {"data": data, "format": formats[attachment.mime_type]},
    }


def data_url(attachment: Attachment) -> str | None:
    """The image as a data URL (the OpenAI format for images), or None if the file is gone or
    is not an image."""
    if not is_image(attachment):
        return None
    try:
        data = file_path(attachment).read_bytes()
    except OSError:
        logger.warning("Missing upload file for attachment %s", attachment.id)
        return None
    return f"data:{attachment.mime_type};base64,{base64.b64encode(data).decode()}"


def copy_to(attachment: Attachment, message_id: int) -> Attachment:
    """The same file, joined to another message: it stays while one of them exists."""
    return Attachment(
        user_id=attachment.user_id,
        message_id=message_id,
        filename=attachment.filename,
        mime_type=attachment.mime_type,
        size=attachment.size,
        storage_name=attachment.storage_name,
    )


def attachments_of(db: Session, message_ids: list[int]) -> dict[int, list[Attachment]]:
    """Attachments of several messages, oldest first, by message id."""
    if not message_ids:
        return {}
    rows = db.exec(
        select(Attachment)
        .where(col(Attachment.message_id).in_(message_ids))
        .order_by(col(Attachment.id))
    ).all()
    found: dict[int, list[Attachment]] = {}
    for row in rows:
        found.setdefault(row.message_id, []).append(row)
    return found


def remove_unused_files(db: Session) -> int:
    """Forgets uploads never sent (after 24 h), then deletes every file no attachment refers to
    (conversation or account deleted). Returns how many files were deleted."""
    db.exec(
        delete(Attachment).where(
            col(Attachment.message_id).is_(None),
            col(Attachment.created_at) < utc_now() - UNSENT_LIFETIME,
        )
    )
    db.commit()
    root = uploads_dir()
    if not root.is_dir():
        return 0
    used = {(a.user_id, a.storage_name) for a in db.exec(select(Attachment)).all()}
    removed = 0
    for folder in root.iterdir():
        if not folder.is_dir() or not folder.name.isdigit():
            continue
        for path in folder.iterdir():
            # "<random>.<ext>" and the files drawn from it ("<random>.<ext>.txt"…).
            original = ".".join(path.name.split(".")[:2])
            if path.is_file() and (int(folder.name), original) not in used:
                path.unlink()
                removed += 1
        if not any(folder.iterdir()):
            folder.rmdir()
    if removed:
        logger.info("Removed %s unused upload file(s)", removed)
    return removed
