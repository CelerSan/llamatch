"""Dictation (step 65): a short recording made in the browser becomes text for the input.

- GET  /api/stt : can the user dictate, and is the message sent at once? (any logged-in user)
- POST /api/stt : a recording -> its text (any logged-in user). The recording is never written
  to the disk nor to the logs.

The engine is the machine-wide one (Administration > Audio et vidéo), see transcription/."""

import anyio
from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel

from llamatch.api.providers import Box, Catalog
from llamatch.attachments import AttachmentError, check_size, decode, detect_audio
from llamatch.auth import CurrentUser, SessionDep
from llamatch.i18n import t
from llamatch.models import UserPreferences
from llamatch.transcription import TranscriptionError
from llamatch.transcription.settings import Engine, load, make_transcriber
from llamatch.video import VideoError, detect_container, probe

router = APIRouter(prefix="/stt", tags=["stt"])


class DictationStatus(BaseModel):
    enabled: bool
    # The user's choice (« Mon compte »): send the message as soon as it is transcribed.
    auto_send: bool


class Recording(BaseModel):
    data_base64: str  # or a data URL


class Dictation(BaseModel):
    text: str  # "" when nothing was said


def extension(data: bytes) -> str:
    """The kind of sound file (its extension), or an error: only sound is accepted. Browsers
    record WebM (Chrome), Ogg (Firefox) or MP4 (Safari)."""
    container = detect_container(data)
    if container is not None:
        found = probe(data)
        if found.has_audio and not found.has_video:
            return "mp4" if container in ("video/mp4", "video/quicktime") else "webm"
    elif (audio := detect_audio(data)) is not None:
        return {"audio/mpeg": "mp3", "audio/mp4": "m4a"}.get(audio, audio.split("/")[1])
    raise AttachmentError(t("stt.not_a_recording"))


@router.get("")
def dictation_status(user: CurrentUser, db: SessionDep) -> DictationStatus:
    saved = db.get(UserPreferences, user.id)
    return DictationStatus(
        enabled=load(db).engine != Engine.OFF,
        auto_send=saved is not None and saved.dictation_send,
    )


@router.post("")
async def dictate(
    payload: Recording, _user: CurrentUser, db: SessionDep, box: Box, models_catalog: Catalog
) -> Dictation:
    settings = load(db)
    if settings.engine == Engine.OFF:
        raise HTTPException(status.HTTP_409_CONFLICT, t("transcription.off"))
    try:
        data = decode(payload.data_base64)
        check_size(data)
        kind = await anyio.to_thread.run_sync(extension, data)
    except (AttachmentError, VideoError) as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    try:
        transcriber = make_transcriber(settings.engine, settings, box, models_catalog.transport)
        result = await transcriber.transcribe(data, f"dictation.{kind}", settings.language or None)
    except TranscriptionError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, t("stt.failed", reason=exc.message)
        ) from exc
    return Dictation(text=result.text.strip())
