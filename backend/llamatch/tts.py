"""Reading answers aloud through an OpenAI-compatible speech server (POST <address>/audio/speech:
Piper, Kokoro-FastAPI, openedai-speech, OpenAI…).

The speech server is its own machine-wide setting (address, optional API key stored encrypted,
model, voice, speed), separate from the chat providers. Stored under "tts" in app_settings."""

from dataclasses import asdict, dataclass

from sqlmodel import Session

from llamatch.app_settings import get_setting, set_setting

SETTING_KEY = "tts"
MAX_INPUT_CHARS = 4096  # limit of OpenAI's speech API; the interface sends shorter parts
MIN_SPEED, MAX_SPEED = 0.25, 4.0


@dataclass(frozen=True)
class TTSSettings:
    enabled: bool = False
    base_url: str = ""
    api_key_encrypted: str | None = None
    api_key_last4: str | None = None
    model: str = "tts-1"
    voice: str = "alloy"
    speed: float = 1.0

    @property
    def active(self) -> bool:
        return self.enabled and bool(self.base_url)


def load(session: Session) -> TTSSettings:
    value = get_setting(session, SETTING_KEY)
    if not isinstance(value, dict):
        return TTSSettings()
    defaults = TTSSettings()
    speed = value.get("speed")
    key = value.get("api_key_encrypted")
    last4 = value.get("api_key_last4")
    return TTSSettings(
        enabled=value.get("enabled") is True,
        base_url=str(value.get("base_url") or ""),
        api_key_encrypted=key if isinstance(key, str) and key else None,
        api_key_last4=last4 if isinstance(last4, str) and key else None,
        model=str(value.get("model") or defaults.model),
        voice=str(value.get("voice") or defaults.voice),
        speed=float(speed) if isinstance(speed, int | float) else defaults.speed,
    )


def save(session: Session, settings: TTSSettings) -> None:
    set_setting(session, SETTING_KEY, asdict(settings))
