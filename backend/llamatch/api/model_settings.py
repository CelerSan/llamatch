"""Generation settings of models.

- /api/admin/model-settings: defaults of every model (administrators).
- /api/model-settings: the logged-in user's own temperature and system prompt for a model
  (personal data: each user only ever sees and changes their own).
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, field_validator
from sqlmodel import select

from llamatch import audit, video_cost
from llamatch.api.providers import Box, Catalog
from llamatch.auth import AdminUser, CurrentUser, SessionDep, require_admin
from llamatch.i18n import t
from llamatch.llm.catalog import can_use_model, make_client
from llamatch.llm.openai_compat import OpenAICompatClient, ProviderError
from llamatch.model_settings import model_defaults, user_overrides
from llamatch.models import ModelSettings, Provider, ProviderType, UserModelSettings, utc_now

admin_router = APIRouter(
    prefix="/admin/model-settings", tags=["model settings"], dependencies=[Depends(require_admin)]
)
router = APIRouter(prefix="/model-settings", tags=["model settings"])

MAX_PROMPT = 20_000


def check_temperature(v: float | None) -> float | None:
    if v is not None and not 0 <= v <= 2:
        raise ValueError(t("model_settings.temperature"))
    return v


def check_prompt(v: str | None) -> str | None:
    if v is None or not v.strip():
        return None
    if len(v) > MAX_PROMPT:
        raise ValueError(t("model_settings.prompt_too_long", max=MAX_PROMPT))
    return v.strip()


def check_tool_names(v: list[str] | None) -> list[str] | None:
    """Names of tools (step 32b complement): kept sorted, without duplicates; empty is null."""
    if not v:
        return None
    if len(v) > 500 or any(not isinstance(n, str) or not n or len(n) > 64 for n in v):
        raise ValueError(t("model_settings.invalid_tools"))
    return sorted(set(v))


class ModelRef(BaseModel):
    provider_id: int
    model_id: str

    @field_validator("model_id")
    @classmethod
    def _model(cls, v: str) -> str:
        v = v.strip()
        if not v or len(v) > 300:
            raise ValueError(t("models.invalid_id"))
        return v


class DefaultSettings(BaseModel):
    """Empty (null) = the server's own default."""

    temperature: float | None = None
    top_p: float | None = None
    max_context: int | None = None
    max_tokens: int | None = None
    system_prompt: str | None = None
    # Send past reasoning back to the model (null = no).
    include_reasoning: bool | None = None
    # What the model reads: null = automatic (what its server announces), true / false =
    # chosen by an administrator.
    supports_vision: bool | None = None
    supports_video: bool | None = None
    supports_audio: bool | None = None
    # Audio files sent to this model: null = the machine-wide choice
    # (Administration > Audio et vidéo).
    transcription: Literal["local", "api", "off"] | None = None
    # Media of older messages sent again: null = the machine-wide choice.
    media_history: Literal["last", "all"] | None = None
    # Anthropic and Google: reasoning budget in tokens (null: no reasoning asked).
    thinking_budget: int | None = None
    # Tools (function calling) offered to the model (null = no; OpenAI-compatible only).
    tools_enabled: bool | None = None
    # Tools taken away from this model for everyone (null or empty: every tool is attributed).
    excluded_tools: list[str] | None = None

    _excluded = field_validator("excluded_tools")(check_tool_names)

    _temperature = field_validator("temperature")(check_temperature)
    _prompt = field_validator("system_prompt")(check_prompt)

    @field_validator("include_reasoning", "tools_enabled")
    @classmethod
    def _flags(cls, v: bool | None) -> bool | None:
        return True if v else None  # "no" is the default: stored as null

    @field_validator("top_p")
    @classmethod
    def _top_p(cls, v: float | None) -> float | None:
        if v is not None and not 0 < v <= 1:
            raise ValueError(t("model_settings.top_p"))
        return v

    @field_validator("max_context")
    @classmethod
    def _context(cls, v: int | None) -> int | None:
        if v is not None and not 256 <= v <= 10_000_000:
            raise ValueError(t("model_settings.max_context"))
        return v

    @field_validator("thinking_budget")
    @classmethod
    def _thinking(cls, v: int | None) -> int | None:
        if v is not None and not 1024 <= v <= 1_000_000:
            raise ValueError(t("model_settings.thinking_budget"))
        return v

    @field_validator("max_tokens")
    @classmethod
    def _tokens(cls, v: int | None) -> int | None:
        if v is not None and not 1 <= v <= 1_000_000:
            raise ValueError(t("model_settings.max_tokens"))
        return v


class ModelDefaults(ModelRef, DefaultSettings):
    pass


class PersonalSettings(BaseModel):
    temperature: float | None = None
    system_prompt: str | None = None
    # Tools the user takes away from this model, for their conversations (null: none).
    excluded_tools: list[str] | None = None

    _excluded = field_validator("excluded_tools")(check_tool_names)

    _temperature = field_validator("temperature")(check_temperature)
    _prompt = field_validator("system_prompt")(check_prompt)


class PersonalSettingsUpdate(ModelRef, PersonalSettings):
    pass


class SettingsForModel(BaseModel):
    defaults: DefaultSettings  # chosen by administrators
    mine: PersonalSettings  # the user's own, for their conversations


def defaults_view(row: ModelSettings | None) -> DefaultSettings:
    if row is None:
        return DefaultSettings()
    return DefaultSettings(
        temperature=row.temperature,
        top_p=row.top_p,
        max_context=row.max_context,
        max_tokens=row.max_tokens,
        system_prompt=row.system_prompt,
        include_reasoning=row.include_reasoning,
        supports_vision=row.supports_vision,
        supports_video=row.supports_video,
        supports_audio=row.supports_audio,
        transcription=row.transcription,  # type: ignore[arg-type]
        media_history=row.media_history,  # type: ignore[arg-type]
        thinking_budget=row.thinking_budget,
        tools_enabled=row.tools_enabled,
        excluded_tools=row.excluded_tools or None,
    )


# --- administrators: defaults of every model ---------------------------------------


@admin_router.get("")
def list_model_defaults(db: SessionDep) -> list[ModelDefaults]:
    rows = db.exec(
        select(ModelSettings).order_by(ModelSettings.provider_id, ModelSettings.model_id)
    )
    return [
        ModelDefaults(
            provider_id=r.provider_id, model_id=r.model_id, **defaults_view(r).model_dump()
        )
        for r in rows
    ]


@admin_router.put("")
def set_model_defaults(payload: ModelDefaults, admin: AdminUser, db: SessionDep) -> ModelDefaults:
    provider = db.get(Provider, payload.provider_id)
    if provider is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("providers.not_found"))
    row = model_defaults(db, payload.provider_id, payload.model_id)
    values = DefaultSettings.model_validate(payload.model_dump()).model_dump()
    if all(v is None for v in values.values()):
        if row is not None:
            db.delete(row)  # nothing left: back to the server's defaults
    else:
        row = row or ModelSettings(provider_id=payload.provider_id, model_id=payload.model_id)
        for field, value in values.items():
            setattr(row, field, value)
        row.updated_at = utc_now()
        db.add(row)
    db.commit()
    audit.record(
        db,
        "model_settings.updated",
        actor=admin,
        details={
            "provider": provider.name,
            "model": payload.model_id,
            "fields": sorted(k for k, v in values.items() if v is not None),
        },
    )
    return ModelDefaults(provider_id=payload.provider_id, model_id=payload.model_id, **values)


# --- every user: their own settings ------------------------------------------------


def ensure_access(db: SessionDep, user: CurrentUser, provider_id: int, model_id: str) -> None:
    if not can_use_model(db, user, provider_id, model_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, t("chat.model_forbidden"))


@router.get("")
def read_settings(
    provider_id: Annotated[int, Query()],
    model_id: Annotated[str, Query(min_length=1, max_length=300)],
    user: CurrentUser,
    db: SessionDep,
) -> SettingsForModel:
    ensure_access(db, user, provider_id, model_id)
    mine = user_overrides(db, user.id, provider_id, model_id)
    return SettingsForModel(
        defaults=defaults_view(model_defaults(db, provider_id, model_id)),
        mine=PersonalSettings(
            temperature=mine.temperature if mine else None,
            system_prompt=mine.system_prompt if mine else None,
            excluded_tools=(mine.excluded_tools or None) if mine else None,
        ),
    )


@router.put("")
def update_my_settings(
    payload: PersonalSettingsUpdate, user: CurrentUser, db: SessionDep
) -> SettingsForModel:
    ensure_access(db, user, payload.provider_id, payload.model_id)
    row = user_overrides(db, user.id, payload.provider_id, payload.model_id)
    if payload.temperature is None and payload.system_prompt is None and not payload.excluded_tools:
        if row is not None:
            db.delete(row)
    else:
        row = row or UserModelSettings(
            user_id=user.id, provider_id=payload.provider_id, model_id=payload.model_id
        )
        row.temperature = payload.temperature
        row.system_prompt = payload.system_prompt
        row.excluded_tools = payload.excluded_tools or None
        row.updated_at = utc_now()
        db.add(row)
    db.commit()
    return read_settings(payload.provider_id, payload.model_id, user, db)


# --- administrators: what a video costs a model (step 29f) ------------------------------


class VideoCostMeasure(ModelRef):
    pass


class VideoCostResult(BaseModel):
    per_pixel: float
    per_second: float
    measured_at: str
    max_tokens: int | None
    # Examples of the rule, to show it in plain words.
    ten_seconds_720p: int
    ten_seconds_480p: int


@admin_router.post("/video-cost")
async def measure_video_cost(
    payload: VideoCostMeasure,
    admin: AdminUser,
    db: SessionDep,
    box: Box,
    models_catalog: Catalog,
) -> VideoCostResult:
    """Sends three test videos to the model (answers of one token) and keeps the rule found:
    what a video costs it in tokens, and its cap. Takes a few minutes on a local server."""
    provider = db.get(Provider, payload.provider_id)
    if provider is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("providers.not_found"))
    if provider.type != ProviderType.OPENAI_COMPATIBLE:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t("video_cost.openai_only"),
        )
    try:
        async with make_client(provider, box, models_catalog.transport) as client:
            assert isinstance(client, OpenAICompatClient)
            cost = await video_cost.measure(client, payload.model_id)
    except ProviderError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, t("video_cost.failed", reason=exc.message)
        ) from exc
    if cost.per_pixel == 0 and cost.per_second == 0:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            t("video_cost.no_tokens"),
        )
    video_cost.save(db, provider.id, payload.model_id, cost)
    audit.record(
        db,
        "model_settings.video_cost_measured",
        actor=admin,
        details={"provider": provider.name, "model": payload.model_id, **cost.__dict__},
    )
    return VideoCostResult(
        **cost.__dict__,
        ten_seconds_720p=cost.estimate(10, 1280, 720) or 0,
        ten_seconds_480p=cost.estimate(10, 854, 480) or 0,
    )
