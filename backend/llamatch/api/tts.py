"""Reading answers aloud (text-to-speech through an OpenAI-compatible speech server).

- GET  /api/tts           : is reading aloud available? (any logged-in user)
- POST /api/tts           : text -> audio (any logged-in user)
- GET/PUT /api/admin/tts  : the speech server setting (administrators only)"""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator

from llamatch import audit, net_guard, tts
from llamatch.api.providers import Box, Catalog, check_base_url
from llamatch.auth import AdminUser, CurrentUser, SessionDep, require_admin
from llamatch.i18n import t
from llamatch.llm.catalog import client_for
from llamatch.llm.openai_compat import ProviderError

router = APIRouter(prefix="/tts", tags=["tts"])
admin_router = APIRouter(prefix="/admin/tts", tags=["admin"], dependencies=[Depends(require_admin)])


class TTSStatus(BaseModel):
    enabled: bool


class SpeechRequest(BaseModel):
    text: str = Field(max_length=tts.MAX_INPUT_CHARS)

    @field_validator("text")
    @classmethod
    def _not_empty(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError(t("tts.nothing_to_read"))
        return value


class TTSSettingsView(BaseModel):
    """What the administration page shows: never the key itself, only its last 4 characters."""

    enabled: bool
    base_url: str
    api_key_last4: str | None
    model: str
    voice: str
    speed: float


class TTSSettingsUpdate(BaseModel):
    enabled: bool = False
    base_url: str = ""
    # None: keep the saved key; "": remove it; anything else: the new key.
    api_key: str | None = None
    model: str = Field(default="tts-1", max_length=200)
    voice: str = Field(default="alloy", max_length=200)
    speed: float = Field(default=1.0, ge=tts.MIN_SPEED, le=tts.MAX_SPEED)

    @field_validator("base_url")
    @classmethod
    def _url(cls, value: str) -> str:
        value = value.strip()
        return check_base_url(value) if value else ""

    @field_validator("model", "voice")
    @classmethod
    def _trimmed(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError(t("tts.model_voice_required"))
        return value

    @model_validator(mode="after")
    def _address_when_enabled(self) -> "TTSSettingsUpdate":
        if self.enabled and not self.base_url:
            raise ValueError(t("tts.address_needed"))
        return self


def view(settings: tts.TTSSettings) -> TTSSettingsView:
    return TTSSettingsView(
        enabled=settings.enabled,
        base_url=settings.base_url,
        api_key_last4=settings.api_key_last4,
        model=settings.model,
        voice=settings.voice,
        speed=settings.speed,
    )


@router.get("")
def tts_status(_user: CurrentUser, db: SessionDep) -> TTSStatus:
    return TTSStatus(enabled=tts.load(db).active)


@router.post("", response_class=Response)
async def speak(
    payload: SpeechRequest, _user: CurrentUser, db: SessionDep, box: Box, models_catalog: Catalog
) -> Response:
    settings = tts.load(db)
    if not settings.active:
        raise HTTPException(status.HTTP_409_CONFLICT, t("tts.not_configured"))
    try:
        client = client_for(
            settings.base_url, settings.api_key_encrypted, box, models_catalog.transport
        )
        async with client:
            audio, media_type = await client.speech(
                settings.model, settings.voice, payload.text, settings.speed
            )
    except ProviderError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, t("tts.failed", reason=exc.message)
        ) from exc
    return Response(content=audio, media_type=media_type, headers={"Cache-Control": "no-store"})


@admin_router.get("")
def get_tts_settings(db: SessionDep) -> TTSSettingsView:
    return view(tts.load(db))


@admin_router.put("")
def set_tts_settings(
    payload: TTSSettingsUpdate, admin: AdminUser, db: SessionDep, box: Box
) -> TTSSettingsView:
    current = tts.load(db)
    key, last4 = current.api_key_encrypted, current.api_key_last4
    if (
        payload.api_key is None
        and key
        and net_guard.keeps_secret_elsewhere(current.base_url, payload.base_url)
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("addresses.new_server_needs_key")
        )
    if payload.api_key is not None:
        new_key = payload.api_key.strip()
        key, last4 = (box.encrypt(new_key), new_key[-4:]) if new_key else (None, None)
    settings = tts.TTSSettings(
        enabled=payload.enabled,
        base_url=payload.base_url,
        api_key_encrypted=key,
        api_key_last4=last4,
        model=payload.model,
        voice=payload.voice,
        speed=payload.speed,
    )
    tts.save(db, settings)
    details = payload.model_dump(exclude={"api_key"})
    details["api_key_changed"] = payload.api_key is not None
    audit.record(db, "settings.tts_changed", actor=admin, details=details)
    return view(settings)
