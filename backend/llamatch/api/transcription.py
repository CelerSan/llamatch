"""Audio and video files: machine-wide settings (administrators only).

- GET/PUT /api/admin/transcription: how recordings (and the sound of videos) are transcribed.
  Each model can override the engine in its own settings (/api/admin/model-settings).
- GET/PUT /api/admin/video: how many still images are kept from each video, and whether the
  media of older messages are sent again."""

import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from llamatch import audit, net_guard
from llamatch.api.providers import Box, check_base_url
from llamatch.app_settings import media_history, set_setting, video_frames
from llamatch.auth import AdminUser, SessionDep, require_admin
from llamatch.i18n import t
from llamatch.transcription.settings import (
    Engine,
    TranscriptionSettings,
    load,
    local_models,
    save,
)

admin_router = APIRouter(
    prefix="/admin/transcription", tags=["admin"], dependencies=[Depends(require_admin)]
)
video_router = APIRouter(
    prefix="/admin/video", tags=["admin"], dependencies=[Depends(require_admin)]
)


class VideoSettings(BaseModel):
    frames: int = Field(ge=1, le=32)
    # Images, sounds and videos of older messages: only the last message holding media sends
    # them again ("last"), or every message ("all"). Each model can choose otherwise.
    media_history: Literal["last", "all"] = "last"


@video_router.get("")
def get_video(db: SessionDep) -> VideoSettings:
    return VideoSettings(frames=video_frames(db), media_history=media_history(db))  # type: ignore[arg-type]


@video_router.put("")
def set_video(payload: VideoSettings, admin: AdminUser, db: SessionDep) -> VideoSettings:
    set_setting(db, "video_frames", payload.frames)
    set_setting(db, "media_history", payload.media_history)
    audit.record(db, "settings.video_changed", actor=admin, details=payload.model_dump())
    return get_video(db)


class TranscriptionView(BaseModel):
    engine: Engine
    local_model: str
    # Whisper models put in the image at build time (WHISPER_MODEL); empty: none.
    local_models: list[str]
    language: str
    api_base_url: str
    api_key_last4: str | None
    api_model: str


class TranscriptionUpdate(BaseModel):
    engine: Literal["local", "api", "off"]
    local_model: str = ""
    language: str = ""
    api_base_url: str = ""
    # None: keep the saved key; "": remove it; anything else: the new key.
    api_key: str | None = None
    api_model: str = Field(default="whisper-1", max_length=200)

    @field_validator("language")
    @classmethod
    def _language(cls, value: str) -> str:
        value = value.strip().lower()
        if value and not re.fullmatch(r"[a-z]{2,3}", value):
            raise ValueError(t("transcription.language_code"))
        return value

    @field_validator("api_base_url")
    @classmethod
    def _url(cls, value: str) -> str:
        value = value.strip()
        return check_base_url(value) if value else ""

    @field_validator("api_model")
    @classmethod
    def _model(cls, value: str) -> str:
        return value.strip() or "whisper-1"


def view(settings: TranscriptionSettings) -> TranscriptionView:
    return TranscriptionView(
        engine=settings.engine,
        local_model=settings.local_model,
        local_models=local_models(),
        language=settings.language,
        api_base_url=settings.api_base_url,
        api_key_last4=settings.api_key_last4,
        api_model=settings.api_model,
    )


@admin_router.get("")
def get_transcription(db: SessionDep) -> TranscriptionView:
    return view(load(db))


@admin_router.put("")
def set_transcription(
    payload: TranscriptionUpdate, admin: AdminUser, db: SessionDep, box: Box
) -> TranscriptionView:
    models = local_models()
    if payload.engine == Engine.LOCAL and not models:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t("transcription.no_whisper"),
        )
    if payload.local_model and payload.local_model not in models:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("transcription.whisper_not_included")
        )
    if payload.engine == Engine.API and not payload.api_base_url:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t("transcription.address_needed"),
        )
    current = load(db)
    key, last4 = current.api_key_encrypted, current.api_key_last4
    if (
        payload.api_key is None
        and key
        and net_guard.keeps_secret_elsewhere(current.api_base_url, payload.api_base_url)
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("addresses.new_server_needs_key")
        )
    if payload.api_key is not None:
        new_key = payload.api_key.strip()
        key, last4 = (box.encrypt(new_key), new_key[-4:]) if new_key else (None, None)
    settings = TranscriptionSettings(
        engine=Engine(payload.engine),
        local_model=payload.local_model,
        language=payload.language,
        api_base_url=payload.api_base_url,
        api_key_encrypted=key,
        api_key_last4=last4,
        api_model=payload.api_model,
    )
    save(db, settings)
    details = payload.model_dump(exclude={"api_key"})
    details["api_key_changed"] = payload.api_key is not None
    audit.record(db, "settings.transcription_changed", actor=admin, details=details)
    return view(settings)
