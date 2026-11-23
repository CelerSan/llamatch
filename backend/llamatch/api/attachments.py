"""Files sent with messages (images, text and code). Personal data: each user only reads their
own (404 otherwise)."""

import math
from datetime import datetime

import anyio
from fastapi import APIRouter, HTTPException, status
from fastapi.responses import FileResponse
from pydantic import BaseModel

from llamatch.api.providers import Box, Catalog
from llamatch.app_settings import video_frames
from llamatch.attachments import (
    AttachmentError,
    check_size,
    clean_filename,
    decode,
    detect_audio,
    detect_mime,
    file_path,
    frames_of,
    is_audio,
    is_document,
    is_image,
    is_video,
    store,
    text_size,
    video_info,
)
from llamatch.auth import CurrentUser, SessionDep
from llamatch.crypto import SecretBox
from llamatch.i18n import t
from llamatch.llm.catalog import ModelCatalog, can_use_model
from llamatch.models import Attachment, User
from llamatch.transcription import TranscriptionError
from llamatch.transcription.settings import Engine, engine_for, make_transcriber
from llamatch.video import VideoError, detect_container, extract_frames, probe

router = APIRouter(prefix="/attachments", tags=["attachments"])


class AttachmentUpload(BaseModel):
    """The file as base64 (or a data URL), with its original name. For audio recordings, the
    model chosen in the input decides how they are transcribed (its own setting, else the
    machine-wide one) and whether the recording itself can be sent."""

    filename: str
    data_base64: str
    provider_id: int | None = None
    model: str | None = None


class AttachmentView(BaseModel):
    id: int
    filename: str
    mime_type: str
    size: int
    created_at: datetime
    # Text, code, documents and transcribed recordings: rough size of their text for the
    # model (≈ 4 bytes per token).
    tokens: int | None = None
    # Videos: how many still images were kept (thumbnail: GET /attachments/{id}/frames/1),
    # length in seconds and picture size (to estimate what they cost a model, step 29f).
    frames: int | None = None
    duration: float | None = None
    width: int | None = None
    height: int | None = None


def view(a: Attachment) -> AttachmentView:
    return AttachmentView(
        id=a.id,
        filename=a.filename,
        mime_type=a.mime_type,
        size=a.size,
        created_at=a.created_at,
        tokens=None if (size := text_size(a)) is None else math.ceil(size / 4),
        frames=len(frames_of(a)) if is_video(a) else None,
        duration=(info := video_info(a)).get("duration"),
        width=info.get("width"),
        height=info.get("height"),
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload(
    payload: AttachmentUpload,
    user: CurrentUser,
    db: SessionDep,
    box: Box,
    models_catalog: Catalog,
) -> AttachmentView:
    """Saves a file to be sent with the next message, recognised from its content: an image
    (PNG, JPEG, WebP or GIF), a PDF, Word (.docx) or PowerPoint (.pptx) document, an audio
    recording (WAV, MP3, OGG/Opus, FLAC, M4A, WebM: transcribed now), a video (MP4, MOV, WebM,
    MKV: still images kept and sound transcribed now) or a text / code file."""
    try:
        data = decode(payload.data_base64)
        transcript = None
        video = None
        container = detect_container(data) if detect_mime(data) is None else None
        if container is not None:
            check_size(data)
            found = await anyio.to_thread.run_sync(probe, data)
            if found.has_video:
                frames = await anyio.to_thread.run_sync(extract_frames, data, video_frames(db))
                video = (container, frames, found)
                if found.has_audio:  # the sound is a bonus: no error when it is not transcribed
                    transcript = await transcribe(
                        payload, data, user, db, box, models_catalog, required=False
                    )
            elif found.has_audio:  # a video file holding only sound (e.g. a WebM recording)
                kind = (
                    "audio/webm" if container in ("video/webm", "video/x-matroska") else "audio/mp4"
                )
                video = (kind, [], None)
                transcript = await transcribe(payload, data, user, db, box, models_catalog)
            else:
                raise AttachmentError(t("attachments.no_image_no_sound"))
        elif detect_mime(data) is None and detect_audio(data) is not None:
            check_size(data)
            transcript = await transcribe(payload, data, user, db, box, models_catalog)
        # Reading a document can take a while: not in the event loop.
        attachment = await anyio.to_thread.run_sync(
            store, db, user.id, payload.filename, data, transcript, video
        )
    except (AttachmentError, VideoError) as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    return view(attachment)


async def transcribe(
    payload: AttachmentUpload,
    data: bytes,
    user: User,
    db: SessionDep,
    box: SecretBox,
    models_catalog: ModelCatalog,
    required: bool = True,
) -> str | None:
    """The recording's transcription, or None when it is not transcribed but the chosen model
    hears audio itself — or, for the sound of a video (`required` False), when transcription is
    off or nothing was said."""
    provider_id, model = payload.provider_id, (payload.model or "").strip()
    if provider_id is None or not model or not can_use_model(db, user, provider_id, model):
        provider_id, model = None, ""
    hears = provider_id is not None and models_catalog.hears_audio(db, provider_id, model)
    engine, settings = engine_for(db, provider_id, model)
    if engine == Engine.OFF:
        if hears or not required:
            return None
        raise AttachmentError(t("attachments.transcription_off"))
    try:
        transcriber = make_transcriber(engine, settings, box, models_catalog.transport)
        result = await transcriber.transcribe(
            data, clean_filename(payload.filename), settings.language or None
        )
    except TranscriptionError as exc:
        raise AttachmentError(t("attachments.transcription_failed", reason=exc.message)) from exc
    if not result.text.strip():
        if hears or not required:
            return None
        raise AttachmentError(t("attachments.no_speech"))
    return result.text


@router.get(
    "/{attachment_id}",
    response_class=FileResponse,
    responses={
        200: {
            "content": {"image/*": {}, "audio/*": {}, "text/plain": {}, "application/*": {}},
            "description": "The file",
        }
    },
)
def read(attachment_id: int, user: CurrentUser, db: SessionDep) -> FileResponse:
    attachment = db.get(Attachment, attachment_id)
    if attachment is None or attachment.user_id != user.id or not file_path(attachment).is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("attachments.file_not_found"))
    # Text files are always shown as plain text: an attached .html or .svg must never run
    # in Llamatch's pages. PDFs, recordings and videos open in the browser; Word and
    # PowerPoint files are downloaded.
    if (
        is_image(attachment)
        or is_audio(attachment)
        or is_video(attachment)
        or attachment.mime_type == "application/pdf"
    ):
        media_type, disposition = attachment.mime_type, "inline"
    elif is_document(attachment):
        media_type, disposition = attachment.mime_type, "attachment"
    else:
        media_type, disposition = "text/plain; charset=utf-8", "inline"
    return FileResponse(
        file_path(attachment),
        filename=attachment.filename,
        content_disposition_type=disposition,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"},
    )


@router.get(
    "/{attachment_id}/frames/{number}",
    response_class=FileResponse,
    responses={200: {"content": {"image/jpeg": {}}, "description": "A still image"}},
)
def read_frame(attachment_id: int, number: int, user: CurrentUser, db: SessionDep) -> FileResponse:
    """A still image kept from a video (1 = the first one, used as its thumbnail)."""
    attachment = db.get(Attachment, attachment_id)
    frames = frames_of(attachment) if attachment and attachment.user_id == user.id else []
    if not 1 <= number <= len(frames):
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("attachments.image_not_found"))
    return FileResponse(
        frames[number - 1][1],
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"},
    )
