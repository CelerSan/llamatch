"""The logged-in user's interface preferences (theme, language, dictation). Personal data:
each user only reads and changes their own."""

from fastapi import APIRouter
from pydantic import BaseModel, field_validator

from llamatch import i18n
from llamatch.auth import CurrentUser, SessionDep
from llamatch.models import ThemeChoice, UserPreferences, utc_now

router = APIRouter(prefix="/preferences", tags=["preferences"])


AUTOMATIC = "auto"


class Preferences(BaseModel):
    theme: ThemeChoice = ThemeChoice.SYSTEM
    # "auto" (the browser's language) or one of the languages of locales/ (step 33e).
    language: str = AUTOMATIC
    # Send a dictated message as soon as it is transcribed (step 65).
    dictation_send: bool = False

    @field_validator("language")
    @classmethod
    def _language(cls, value: str) -> str:
        if value != AUTOMATIC and value not in i18n.available():
            raise ValueError(i18n.t("preferences.unknown_language", code=value[:16]))
        return value


@router.get("")
def read_preferences(user: CurrentUser, db: SessionDep) -> Preferences:
    saved = db.get(UserPreferences, user.id)
    if saved is None:
        return Preferences()
    language = saved.language if saved.language in i18n.available() else AUTOMATIC
    return Preferences(
        theme=ThemeChoice(saved.theme), language=language, dictation_send=saved.dictation_send
    )


@router.put("")
def save_preferences(payload: Preferences, user: CurrentUser, db: SessionDep) -> Preferences:
    """Only the fields sent change (the theme can be saved without the language)."""
    saved = db.get(UserPreferences, user.id) or UserPreferences(user_id=user.id)
    if "theme" in payload.model_fields_set:
        saved.theme = payload.theme
    if "language" in payload.model_fields_set:
        saved.language = payload.language
    if "dictation_send" in payload.model_fields_set:
        saved.dictation_send = payload.dictation_send
    saved.updated_at = utc_now()
    db.add(saved)
    db.commit()
    return read_preferences(user, db)
