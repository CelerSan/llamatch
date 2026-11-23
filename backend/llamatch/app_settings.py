"""Machine-wide settings stored in the app_settings table (JSON values)."""

import json
from enum import StrEnum
from typing import Any

from sqlmodel import Session

from llamatch.models import AppSetting, utc_now


class RegistrationMode(StrEnum):
    CLOSED = "closed"  # only administrators create accounts (default)
    APPROVAL = "approval"  # self-registration, account pending until an admin approves it
    OPEN = "open"  # self-registration, account usable immediately


DEFAULTS: dict[str, Any] = {
    "registration_mode": RegistrationMode.CLOSED.value,
    "default_model": None,  # {"provider_id": int, "model_id": str}
    "video_frames": 8,  # still images kept from each video (step 29e)
    # Images, sounds and videos of older messages sent again to the model: "last" (only the
    # last message holding media) or "all" (step 29f).
    "media_history": "last",
}


def get_setting(session: Session, key: str) -> Any:
    record = session.get(AppSetting, key)
    if record is None:
        return DEFAULTS.get(key)
    return json.loads(record.value)


def set_setting(session: Session, key: str, value: Any) -> None:
    record = session.get(AppSetting, key) or AppSetting(key=key, value="null")
    record.value = json.dumps(value)
    record.updated_at = utc_now()
    session.add(record)
    session.commit()


def registration_mode(session: Session) -> RegistrationMode:
    try:
        return RegistrationMode(get_setting(session, "registration_mode"))
    except ValueError:
        return RegistrationMode.CLOSED


def default_model(session: Session) -> tuple[int, str] | None:
    """The model offered by default for new conversations (chosen by an administrator)."""
    value = get_setting(session, "default_model")
    if not isinstance(value, dict):
        return None
    provider_id, model_id = value.get("provider_id"), value.get("model_id")
    if not isinstance(provider_id, int) or not isinstance(model_id, str) or not model_id:
        return None
    return provider_id, model_id


def video_frames(session: Session) -> int:
    """How many still images are kept from a video sent with a message (1 to 32)."""
    value = get_setting(session, "video_frames")
    return value if isinstance(value, int) and 1 <= value <= 32 else DEFAULTS["video_frames"]


def media_history(session: Session, provider_id: int | None = None, model_id: str = "") -> str:
    """ "last" or "all": the model's own choice, else the machine-wide one."""
    if provider_id is not None and model_id:
        from llamatch.model_settings import model_defaults

        own = model_defaults(session, provider_id, model_id)
        if own is not None and own.media_history in ("last", "all"):
            return own.media_history
    value = get_setting(session, "media_history")
    return value if value in ("last", "all") else "last"
