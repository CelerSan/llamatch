"""Transcription settings: the machine-wide choice (Administration > Audio et vidéo, stored under
"transcription" in app_settings) and a per-model override (Administration > Modèles,
model_settings.transcription)."""

from dataclasses import asdict, dataclass
from enum import StrEnum
from pathlib import Path

import httpx
from sqlmodel import Session

from llamatch.app_settings import get_setting, set_setting
from llamatch.config import get_settings
from llamatch.crypto import SecretBox, SecretDecryptionError
from llamatch.i18n import t
from llamatch.model_settings import model_defaults
from llamatch.transcription.api import ApiWhisper
from llamatch.transcription.base import Transcriber, TranscriptionError
from llamatch.transcription.local import LocalWhisper, available_models

SETTING_KEY = "transcription"


class Engine(StrEnum):
    LOCAL = "local"
    API = "api"
    OFF = "off"


@dataclass(frozen=True)
class TranscriptionSettings:
    engine: Engine
    local_model: str = ""  # one of the models in the image ("" : the first one)
    language: str = ""  # ISO code, "" = detect it
    api_base_url: str = ""
    api_key_encrypted: str | None = None
    api_key_last4: str | None = None
    api_model: str = "whisper-1"


def whisper_dir() -> Path:
    return get_settings().whisper_dir


def local_models() -> list[str]:
    return available_models(whisper_dir())


def load(session: Session) -> TranscriptionSettings:
    """Saved settings; by default the local engine when the image holds a model, else off."""
    value = get_setting(session, SETTING_KEY)
    if not isinstance(value, dict):
        return TranscriptionSettings(engine=Engine.LOCAL if local_models() else Engine.OFF)
    try:
        engine = Engine(value.get("engine"))
    except ValueError:
        engine = Engine.OFF
    key = value.get("api_key_encrypted")
    return TranscriptionSettings(
        engine=engine,
        local_model=str(value.get("local_model") or ""),
        language=str(value.get("language") or ""),
        api_base_url=str(value.get("api_base_url") or ""),
        api_key_encrypted=key if isinstance(key, str) and key else None,
        api_key_last4=value.get("api_key_last4") if key else None,
        api_model=str(value.get("api_model") or "whisper-1"),
    )


def save(session: Session, settings: TranscriptionSettings) -> None:
    set_setting(session, SETTING_KEY, asdict(settings))


def engine_for(
    session: Session, provider_id: int | None, model_id: str | None
) -> tuple[Engine, TranscriptionSettings]:
    """The engine used with this chat model: its own choice, else the machine-wide one."""
    settings = load(session)
    if provider_id is not None and model_id:
        own = model_defaults(session, provider_id, model_id)
        if own is not None and own.transcription:
            try:
                return Engine(own.transcription), settings
            except ValueError:
                pass
    return settings.engine, settings


def make_transcriber(
    engine: Engine,
    settings: TranscriptionSettings,
    box: SecretBox,
    transport: httpx.AsyncBaseTransport | None = None,
) -> Transcriber:
    if engine == Engine.LOCAL:
        models = local_models()
        model = settings.local_model if settings.local_model in models else ""
        if not model and not models:
            raise TranscriptionError(t("transcription.no_whisper_use_api"))
        return LocalWhisper(model or models[0], whisper_dir())
    if engine == Engine.API:
        if not settings.api_base_url:
            raise TranscriptionError(t("transcription.no_address"))
        api_key = None
        if settings.api_key_encrypted:
            try:
                api_key = box.decrypt(settings.api_key_encrypted)
            except SecretDecryptionError as exc:
                raise TranscriptionError(t("transcription.key_unreadable")) from exc
        return ApiWhisper(settings.api_base_url, api_key, settings.api_model, transport)
    raise TranscriptionError(t("transcription.off"))
