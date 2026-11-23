"""Models offered by the configured providers: short cache and access rules."""

import logging
import time
from dataclasses import dataclass, field

import httpx
from sqlmodel import Session, select

from llamatch.config import get_settings
from llamatch.crypto import SecretBox, SecretDecryptionError
from llamatch.i18n import t
from llamatch.llm.anthropic import AnthropicClient
from llamatch.llm.base import LLMProvider
from llamatch.llm.google import GeminiClient
from llamatch.llm.openai_compat import (
    ModelInfo,
    OpenAICompatClient,
    ProviderError,
    Timeouts,
)
from llamatch.model_settings import model_defaults
from llamatch.models import ModelAccess, ModelVisibility, Provider, ProviderType, Role, User

logger = logging.getLogger(__name__)

CACHE_SECONDS = 60.0


def make_client(
    provider: Provider, box: SecretBox, transport: httpx.AsyncBaseTransport | None = None
) -> LLMProvider:
    """Builds a client for `provider` (OpenAI-compatible, Anthropic or Google, from its type);
    raises ProviderError if its key cannot be decrypted."""
    if provider.type in (ProviderType.ANTHROPIC, ProviderType.GOOGLE):
        api_key = decrypt_key(provider.api_key_encrypted, box)
        kind = AnthropicClient if provider.type == ProviderType.ANTHROPIC else GeminiClient
        return kind(provider.base_url, api_key, timeouts(), transport)
    return client_for(provider.base_url, provider.api_key_encrypted, box, transport)


def decrypt_key(api_key_encrypted: str | None, box: SecretBox) -> str | None:
    if not api_key_encrypted:
        return None
    try:
        return box.decrypt(api_key_encrypted)
    except SecretDecryptionError as exc:
        raise ProviderError("auth", t("llm.key_unreadable")) from exc


def timeouts() -> Timeouts:
    settings = get_settings()
    return Timeouts(
        connect=settings.llm_connect_timeout,
        request=settings.llm_request_timeout,
        stream=settings.llm_stream_timeout,
    )


def client_for(
    base_url: str,
    api_key_encrypted: str | None,
    box: SecretBox,
    transport: httpx.AsyncBaseTransport | None = None,
) -> OpenAICompatClient:
    """Builds a client for an OpenAI-compatible server whose key is stored encrypted."""
    return OpenAICompatClient(base_url, decrypt_key(api_key_encrypted, box), timeouts(), transport)


@dataclass
class ModelCatalog:
    """Per-provider cache of the model list (60 s), shared by the whole application."""

    transport: httpx.AsyncBaseTransport | None = None
    ttl: float = CACHE_SECONDS
    _cache: dict[int, tuple[float, list[ModelInfo]]] = field(default_factory=dict)

    def invalidate(self, provider_id: int) -> None:
        self._cache.pop(provider_id, None)

    def cached_model(self, provider_id: int, model_id: str) -> ModelInfo | None:
        """What the server announced for this model when its list was last read (even if that
        was more than a minute ago: it rarely changes). None: unknown."""
        cached = self._cache.get(provider_id)
        for model in cached[1] if cached else []:
            if model.id == model_id:
                return model
        return None

    def context_length(self, provider_id: int, model_id: str) -> int | None:
        model = self.cached_model(provider_id, model_id)
        return model.context_length if model else None

    def reads(self, db: Session, provider_id: int, model_id: str, what: str) -> bool:
        """Does this model read "vision" (images), "video" or "audio"? The administrator's
        choice, else what its server announces, else no (same rule as /api/models)."""
        own = model_defaults(db, provider_id, model_id)
        chosen = getattr(own, f"supports_{what}") if own is not None else None
        if chosen is not None:
            return chosen
        model = self.cached_model(provider_id, model_id)
        return bool(model and getattr(model, what))

    def hears_audio(self, db: Session, provider_id: int, model_id: str) -> bool:
        return self.reads(db, provider_id, model_id, "audio")

    def remember(self, provider_id: int, models: list[ModelInfo]) -> None:
        self._cache[provider_id] = (time.monotonic(), models)

    async def models(self, provider: Provider, box: SecretBox) -> list[ModelInfo]:
        cached = self._cache.get(provider.id)
        if cached and time.monotonic() - cached[0] < self.ttl:
            return cached[1]
        async with make_client(provider, box, self.transport) as client:
            models = await client.list_models()
        self.remember(provider.id, models)
        return models


def visibilities(db: Session, provider_id: int) -> dict[str, str]:
    rows = db.exec(select(ModelAccess).where(ModelAccess.provider_id == provider_id)).all()
    return {row.model_id: row.visibility for row in rows}


def is_visible_to(user: User, visibility: str) -> bool:
    """May this user use a model with this visibility? A hidden model is only left out of the
    picker: it can still be used (conversations already using it keep working)."""
    return visibility in (ModelVisibility.ALL, ModelVisibility.HIDDEN) or user.role == Role.ADMIN


def can_use_model(db: Session, user: User, provider_id: int, model_id: str) -> bool:
    """Access check used when sending a message (step 14)."""
    provider = db.get(Provider, provider_id)
    if provider is None or not provider.enabled:
        return False
    visibility = visibilities(db, provider_id).get(model_id, ModelVisibility.ALL)
    return is_visible_to(user, visibility)


def set_visibility(db: Session, provider_id: int, model_id: str, visibility: str) -> None:
    row = db.exec(
        select(ModelAccess).where(
            ModelAccess.provider_id == provider_id, ModelAccess.model_id == model_id
        )
    ).first()
    if visibility == ModelVisibility.ALL:
        if row is not None:
            db.delete(row)  # "all" is the default: no row needed
    else:
        row = row or ModelAccess(provider_id=provider_id, model_id=model_id)
        row.visibility = visibility
        db.add(row)
    db.commit()
