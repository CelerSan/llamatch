"""Models available to the logged-in user, across all enabled providers; and the model library
of the administration (/api/admin/models: every model, its visibility, favourite, roles)."""

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlmodel import select

from llamatch import audit, model_library, video_cost
from llamatch.app_settings import default_model
from llamatch.auth import AdminUser, CurrentUser, SessionDep, require_admin
from llamatch.i18n import t
from llamatch.llm.base import ModelInfo
from llamatch.llm.catalog import can_use_model, is_visible_to, visibilities
from llamatch.llm.openai_compat import ProviderError
from llamatch.models import ModelSettings, ModelVisibility, Provider
from llamatch.video_cost import VideoCost

logger = logging.getLogger(__name__)

router = APIRouter(tags=["models"])
admin_router = APIRouter(
    prefix="/admin/models", tags=["admin"], dependencies=[Depends(require_admin)]
)


class Detected(BaseModel):
    """What the model's server announces (None: it says nothing)."""

    vision: bool | None
    video: bool | None
    audio: bool | None
    context_length: int | None


class VideoCostView(BaseModel):
    """tokens ≈ min(duration × (per_pixel × width × height + per_second), max_tokens)."""

    per_pixel: float
    per_second: float
    measured_at: str
    max_tokens: int | None = None


class AvailableModel(BaseModel):
    """Never includes the provider's address nor its key. The `supports_*` flags are the ones
    used: an administrator's choice (Administration > Modèles), else what the server announces,
    else no."""

    provider_id: int
    provider_name: str
    model_id: str
    supports_vision: bool
    supports_video: bool
    supports_audio: bool
    # Tokens: the administrator's maximum context, else the one the server announces.
    context_length: int | None
    detected: Detected
    # What a video costs this model, measured on its server (step 29f); null: not measured.
    video_cost: VideoCostView | None = None
    # Not offered in the picker (still usable by conversations that already use it).
    hidden: bool = False
    favorite: bool = False  # shown first in the picker
    manual: bool = False  # added by hand by an administrator (the server does not list it)


def describe(
    provider: Provider,
    model: ModelInfo,
    settings: ModelSettings | None,
    cost: VideoCost | None = None,
    *,
    hidden: bool = False,
    favorite: bool = False,
    manual: bool = False,
) -> AvailableModel:
    def flag(chosen: bool | None, announced: bool | None) -> bool:
        return chosen if chosen is not None else bool(announced)

    return AvailableModel(
        provider_id=provider.id,
        provider_name=provider.name,
        model_id=model.id,
        supports_vision=flag(settings and settings.supports_vision, model.vision),
        supports_video=flag(settings and settings.supports_video, model.video),
        supports_audio=flag(settings and settings.supports_audio, model.audio),
        context_length=(settings and settings.max_context) or model.context_length,
        detected=Detected(
            vision=model.vision,
            video=model.video,
            audio=model.audio,
            context_length=model.context_length,
        ),
        video_cost=VideoCostView(**cost.__dict__) if cost else None,
        hidden=hidden,
        favorite=favorite,
        manual=manual,
    )


class DefaultModel(BaseModel):
    provider_id: int
    model_id: str


@router.get("/models/default")
def get_default_model(user: CurrentUser, db: SessionDep) -> DefaultModel | None:
    """The model offered for new conversations, if this user may use it (else null)."""
    chosen = default_model(db)
    if chosen is None or not can_use_model(db, user, *chosen):
        return None
    return DefaultModel(provider_id=chosen[0], model_id=chosen[1])


@router.get("/models")
async def available_models(
    request: Request, user: CurrentUser, db: SessionDep
) -> list[AvailableModel]:
    """Hidden models are listed too (flag `hidden`): the picker leaves them out, but a
    conversation that uses one still finds it."""
    catalog = request.app.state.model_catalog
    box = request.app.state.secret_box
    providers = db.exec(select(Provider).where(Provider.enabled).order_by(Provider.name)).all()
    stars = model_library.favorites(db)
    result: list[AvailableModel] = []
    for provider in providers:
        try:
            models = await catalog.models(provider, box)
        except ProviderError as exc:
            logger.warning("Provider %s unavailable: %s", provider.name, exc.message)
            continue
        access = visibilities(db, provider.id)
        settings = settings_of(db, provider.id)
        manual = model_library.manual_models(db, provider.id)
        for m, added in model_library.with_manual(models, manual):
            visibility = access.get(m.id, ModelVisibility.ALL)
            if not is_visible_to(user, visibility):
                continue
            result.append(
                describe(
                    provider,
                    m,
                    settings.get(m.id),
                    video_cost.load(db, provider.id, m.id),
                    hidden=visibility == ModelVisibility.HIDDEN,
                    favorite=model_library.key(provider.id, m.id) in stars,
                    manual=added,
                )
            )
    return result


def settings_of(db: SessionDep, provider_id: int) -> dict[str, ModelSettings]:
    return {
        row.model_id: row
        for row in db.exec(select(ModelSettings).where(ModelSettings.provider_id == provider_id))
    }


# --- administration: the model library --------------------------------------------------

Role = Literal["default", "title"]


class LibraryModel(AvailableModel):
    visibility: ModelVisibility
    roles: list[Role]
    # Used by a role but no longer listed by its server (shown with a warning).
    missing: bool = False


class LibraryProvider(BaseModel):
    id: int
    name: str
    type: str
    enabled: bool
    error: str | None  # its models could not be listed
    models: list[LibraryModel]


@admin_router.get("")
async def model_library_view(request: Request, db: SessionDep) -> list[LibraryProvider]:
    """Every provider and every model (hidden, admins only, added by hand), with its roles."""
    catalog = request.app.state.model_catalog
    box = request.app.state.secret_box
    stars = model_library.favorites(db)
    roles: dict[tuple[int, str], list[Role]] = {}
    for role, chosen in (("default", default_model(db)), ("title", model_library.title_model(db))):
        if chosen is not None:
            roles.setdefault(chosen, []).append(role)  # type: ignore[arg-type]
    library: list[LibraryProvider] = []
    for provider in db.exec(select(Provider).order_by(Provider.name)).all():
        models: list[ModelInfo] = []
        error = None
        if provider.enabled:
            try:
                models = await catalog.models(provider, box)
            except ProviderError as exc:
                error = exc.message
        access = visibilities(db, provider.id)
        settings = settings_of(db, provider.id)
        entries = model_library.with_manual(models, model_library.manual_models(db, provider.id))
        listed = {m.id for m, _ in entries}
        if provider.enabled and error is None:
            # A model holding a role that the server no longer lists: shown, with a warning.
            for (pid, model_id), _ in roles.items():
                if pid == provider.id and model_id not in listed:
                    entries.append((ModelInfo(id=model_id), False))
        items = []
        for m, added in entries:
            visibility = ModelVisibility(access.get(m.id, ModelVisibility.ALL))
            described = describe(
                provider,
                m,
                settings.get(m.id),
                video_cost.load(db, provider.id, m.id),
                hidden=visibility == ModelVisibility.HIDDEN,
                favorite=model_library.key(provider.id, m.id) in stars,
                manual=added,
            )
            items.append(
                LibraryModel(
                    **described.model_dump(),
                    visibility=visibility,
                    roles=roles.get((provider.id, m.id), []),
                    missing=m.id not in listed,
                )
            )
        library.append(
            LibraryProvider(
                id=provider.id,
                name=provider.name,
                type=provider.type,
                enabled=provider.enabled,
                error=error,
                models=items,
            )
        )
    return library


class FavoriteUpdate(BaseModel):
    provider_id: int
    model_id: str = Field(min_length=1, max_length=300)
    favorite: bool


@admin_router.put("/favorite", status_code=status.HTTP_204_NO_CONTENT)
def set_favorite(payload: FavoriteUpdate, admin: AdminUser, db: SessionDep) -> None:
    if db.get(Provider, payload.provider_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("providers.not_found"))
    model_library.set_favorite(db, payload.provider_id, payload.model_id, payload.favorite)
    audit.record(db, "model.favorite_changed", actor=admin, details=payload.model_dump())


class TitleModel(BaseModel):
    """Both null: the conversation's own model writes its title (default)."""

    provider_id: int | None = None
    model_id: str | None = None


@admin_router.get("/title-model")
def get_title_model(db: SessionDep) -> TitleModel:
    chosen = model_library.title_model(db)
    return TitleModel(provider_id=chosen[0], model_id=chosen[1]) if chosen else TitleModel()


@admin_router.put("/title-model")
def set_title_model(payload: TitleModel, admin: AdminUser, db: SessionDep) -> TitleModel:
    model_id = (payload.model_id or "").strip()
    chosen = None
    if payload.provider_id is not None and model_id:
        if db.get(Provider, payload.provider_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("providers.not_found"))
        chosen = (payload.provider_id, model_id)
    model_library.set_title_model(db, chosen)
    audit.record(db, "settings.title_model_changed", actor=admin, details={"model": chosen})
    return get_title_model(db)
