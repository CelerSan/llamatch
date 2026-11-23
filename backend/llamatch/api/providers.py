"""LLM providers (administrators only). API keys are encrypted and never returned."""

from datetime import datetime
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator

from llamatch import audit, model_library, net_guard
from llamatch.auth import AdminUser, SessionDep, require_admin
from llamatch.crypto import SecretBox
from llamatch.i18n import t
from llamatch.llm.catalog import ModelCatalog, make_client, set_visibility, visibilities
from llamatch.llm.openai_compat import ProviderError, test_connection
from llamatch.models import ModelVisibility, Provider, ProviderType, utc_now

router = APIRouter(
    prefix="/admin/providers", tags=["providers"], dependencies=[Depends(require_admin)]
)


def check_base_url(value: str) -> str:
    value = value.strip()
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.hostname or " " in value:
        raise ValueError(t("providers.invalid_url"))
    net_guard.check_url(value)  # step 33b: metadata addresses… (see net_guard.py)
    return value.rstrip("/")


def check_name(value: str) -> str:
    value = value.strip()
    if not value or len(value) > 100:
        raise ValueError(t("providers.name_required"))
    return value


class ProviderCreate(BaseModel):
    name: str
    type: ProviderType = ProviderType.OPENAI_COMPATIBLE
    base_url: str
    api_key: str | None = None
    enabled: bool = True

    _name = field_validator("name")(check_name)
    _url = field_validator("base_url")(check_base_url)


class ProviderUpdate(BaseModel):
    """Omitted fields are unchanged. api_key: a new key replaces the old one;
    null or "" removes it."""

    name: str | None = None
    type: ProviderType | None = None
    base_url: str | None = None
    api_key: str | None = None
    enabled: bool | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: str | None) -> str | None:
        return None if v is None else check_name(v)

    @field_validator("base_url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        return None if v is None else check_base_url(v)


class ProviderView(BaseModel):
    id: int
    name: str
    type: ProviderType
    base_url: str
    enabled: bool
    has_api_key: bool
    api_key_last4: str | None
    created_at: datetime
    updated_at: datetime


def view(p: Provider) -> ProviderView:
    return ProviderView(
        id=p.id,
        name=p.name,
        type=ProviderType(p.type),
        base_url=p.base_url,
        enabled=p.enabled,
        has_api_key=p.api_key_encrypted is not None,
        api_key_last4=p.api_key_last4 if p.api_key_encrypted else None,
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


def secret_box(request: Request) -> SecretBox:
    return request.app.state.secret_box


Box = Annotated[SecretBox, Depends(secret_box)]


def catalog(request: Request) -> ModelCatalog:
    return request.app.state.model_catalog


Catalog = Annotated[ModelCatalog, Depends(catalog)]


def set_api_key(provider: Provider, api_key: str | None, box: SecretBox) -> None:
    api_key = (api_key or "").strip()
    if api_key:
        provider.api_key_encrypted = box.encrypt(api_key)
        provider.api_key_last4 = api_key[-4:]
    else:
        provider.api_key_encrypted = None
        provider.api_key_last4 = None


def ensure_unique_name(db: SessionDep, name: str, exclude_id: int | None = None) -> None:
    """Two providers may not share a name, whatever the case ("Qwen" = "qwen")."""
    from sqlmodel import func, select

    query = select(Provider.id).where(func.lower(Provider.name) == name.lower())
    if exclude_id is not None:
        query = query.where(Provider.id != exclude_id)
    if db.exec(query).first() is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, t("providers.name_taken"))


def get_provider(provider_id: int, db: SessionDep) -> Provider:
    provider = db.get(Provider, provider_id)
    if provider is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("providers.not_found"))
    return provider


Target = Annotated[Provider, Depends(get_provider)]


@router.get("")
def list_providers(db: SessionDep) -> list[ProviderView]:
    from sqlmodel import select

    return [view(p) for p in db.exec(select(Provider).order_by(Provider.name)).all()]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_provider(
    payload: ProviderCreate, admin: AdminUser, db: SessionDep, box: Box
) -> ProviderView:
    ensure_unique_name(db, payload.name)
    provider = Provider(
        name=payload.name, type=payload.type, base_url=payload.base_url, enabled=payload.enabled
    )
    set_api_key(provider, payload.api_key, box)
    db.add(provider)
    db.commit()
    db.refresh(provider)
    audit.record(db, "provider.created", actor=admin, details={"provider": provider.name})
    return view(provider)


@router.get("/{provider_id}")
def read_provider(provider: Target) -> ProviderView:
    return view(provider)


@router.patch("/{provider_id}")
def update_provider(
    payload: ProviderUpdate,
    provider: Target,
    admin: AdminUser,
    db: SessionDep,
    box: Box,
    models_catalog: Catalog,
) -> ProviderView:
    changed = payload.model_fields_set
    if "name" in changed and payload.name is not None:
        ensure_unique_name(db, payload.name, exclude_id=provider.id)
    if (
        "base_url" in changed
        and "api_key" not in changed
        and provider.api_key_encrypted
        and net_guard.keeps_secret_elsewhere(provider.base_url, payload.base_url)
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("addresses.new_server_needs_key")
        )
    models_catalog.invalidate(provider.id)
    if "name" in changed and payload.name is not None:
        provider.name = payload.name
    if "type" in changed and payload.type is not None:
        provider.type = payload.type
    if "base_url" in changed and payload.base_url is not None:
        provider.base_url = payload.base_url
    if "enabled" in changed and payload.enabled is not None:
        provider.enabled = payload.enabled
    if "api_key" in changed:
        set_api_key(provider, payload.api_key, box)
    provider.updated_at = utc_now()
    db.add(provider)
    db.commit()
    db.refresh(provider)
    audit.record(
        db,
        "provider.updated",
        actor=admin,
        # Field names only: the key itself is never written to the journal.
        details={"provider": provider.name, "fields": sorted(changed)},
    )
    return view(provider)


@router.delete("/{provider_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_provider(
    provider: Target, admin: AdminUser, db: SessionDep, models_catalog: Catalog
) -> None:
    models_catalog.invalidate(provider.id)
    name = provider.name
    model_library.forget_provider(db, provider.id)
    db.delete(provider)
    db.commit()
    audit.record(db, "provider.deleted", actor=admin, details={"provider": name})


# --- connection test, models and access ---------------------------------------


class ConnectionTest(BaseModel):
    ok: bool
    duration_ms: int
    model_count: int
    error: str | None


class ProviderModel(BaseModel):
    id: str
    owned_by: str | None
    visibility: ModelVisibility
    manual: bool = False  # added by hand: the server does not list it


class ModelAccessUpdate(BaseModel):
    model_id: str
    visibility: ModelVisibility


@router.post("/{provider_id}/test")
async def test_provider(provider: Target, box: Box, models_catalog: Catalog) -> ConnectionTest:
    try:
        client = make_client(provider, box, models_catalog.transport)
    except ProviderError as exc:
        models_catalog.invalidate(provider.id)
        return ConnectionTest(ok=False, duration_ms=0, model_count=0, error=exc.message)
    async with client:
        report, models = await test_connection(client)
    # The test is live: its result also refreshes the cached model list, so a failed test
    # immediately removes the provider's models from /api/models.
    if report.ok:
        models_catalog.remember(provider.id, models)
    else:
        models_catalog.invalidate(provider.id)
    return ConnectionTest(**report.__dict__)


@router.get("/{provider_id}/models")
async def provider_models(
    provider: Target, db: SessionDep, box: Box, models_catalog: Catalog
) -> list[ProviderModel]:
    try:
        models = await models_catalog.models(provider, box)
    except ProviderError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, exc.message) from exc
    access = visibilities(db, provider.id)
    manual = model_library.manual_models(db, provider.id)
    return [
        ProviderModel(
            id=m.id,
            owned_by=m.owned_by,
            visibility=ModelVisibility(access.get(m.id, ModelVisibility.ALL)),
            manual=added,
        )
        for m, added in model_library.with_manual(models, manual)
    ]


@router.put("/{provider_id}/model-access", status_code=status.HTTP_204_NO_CONTENT)
def update_model_access(
    payload: ModelAccessUpdate, provider: Target, admin: AdminUser, db: SessionDep
) -> None:
    model_id = payload.model_id.strip()
    if not model_id or len(model_id) > 300:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("models.invalid_id"))
    set_visibility(db, provider.id, model_id, payload.visibility)
    audit.record(
        db,
        "model.access_changed",
        actor=admin,
        details={"provider": provider.name, "model": model_id, "to": payload.visibility},
    )


class BulkAccess(BaseModel):
    """ "show": hidden models become visible to all (admins-only ones stay so);
    "hide": every listed model is hidden."""

    action: Literal["show", "hide"]


@router.put("/{provider_id}/model-access/all")
async def update_all_model_access(
    payload: BulkAccess,
    provider: Target,
    admin: AdminUser,
    db: SessionDep,
    box: Box,
    models_catalog: Catalog,
) -> list[ProviderModel]:
    models = await provider_models(provider, db, box, models_catalog)
    for model in models:
        if payload.action == "hide":
            set_visibility(db, provider.id, model.id, ModelVisibility.HIDDEN)
        elif model.visibility == ModelVisibility.HIDDEN:
            set_visibility(db, provider.id, model.id, ModelVisibility.ALL)
    audit.record(
        db,
        "model.access_changed",
        actor=admin,
        details={"provider": provider.name, "model": "*", "to": payload.action},
    )
    return await provider_models(provider, db, box, models_catalog)


class ManualModel(BaseModel):
    model_id: str = Field(min_length=1, max_length=300)

    @field_validator("model_id")
    @classmethod
    def _id(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError(t("models.invalid_id"))
        return v


@router.post("/{provider_id}/manual-models", status_code=status.HTTP_201_CREATED)
def add_manual_model(
    payload: ManualModel, provider: Target, admin: AdminUser, db: SessionDep
) -> list[str]:
    """A model the server does not list (some do not list them all): offered anyway."""
    ids = model_library.manual_models(db, provider.id)
    if payload.model_id not in ids:
        model_library.set_manual_models(db, provider.id, [*ids, payload.model_id])
    audit.record(
        db,
        "model.manual_added",
        actor=admin,
        details={"provider": provider.name, "model": payload.model_id},
    )
    return model_library.manual_models(db, provider.id)


@router.delete("/{provider_id}/manual-models", status_code=status.HTTP_204_NO_CONTENT)
def remove_manual_model(
    model_id: Annotated[str, Query(min_length=1, max_length=300)],
    provider: Target,
    admin: AdminUser,
    db: SessionDep,
) -> None:
    ids = model_library.manual_models(db, provider.id)
    if model_id not in ids:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("providers.manual_model_not_found"))
    model_library.set_manual_models(db, provider.id, [i for i in ids if i != model_id])
    audit.record(
        db,
        "model.manual_removed",
        actor=admin,
        details={"provider": provider.name, "model": model_id},
    )
