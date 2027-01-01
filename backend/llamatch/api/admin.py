"""Administration: accounts, registration mode and the administration journal.

Every route here requires an administrator (403 otherwise)."""

import json
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlmodel import col, delete, func, or_, select

from llamatch import audit
from llamatch.app_settings import (
    RegistrationMode,
    default_model,
    registration_mode,
    set_setting,
)
from llamatch.attachments import remove_unused_files
from llamatch.auth import AdminUser, SessionDep, require_admin
from llamatch.documents import remove_unused_documents
from llamatch.i18n import t
from llamatch.models import AuditLog, Provider, Role, User, UserSession
from llamatch.personas import remove_unused_avatars
from llamatch.security import PasswordTooShortError, hash_password
from llamatch.users import (
    UserError,
    create_user,
    generate_temporary_password,
    is_last_active_admin,
)

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin)])


class AdminUserView(BaseModel):
    id: str = Field(validation_alias="public_id")  # the public id (step 33a)
    username: str
    display_name: str
    email: str | None
    role: Role
    is_active: bool
    must_change_password: bool
    created_at: datetime
    last_login_at: datetime | None


class UserCreate(BaseModel):
    username: str
    display_name: str
    role: Role = Role.USER
    email: str | None = None


class UserCreated(BaseModel):
    user: AdminUserView
    temporary_password: str


class UserUpdate(BaseModel):
    role: Role | None = None
    is_active: bool | None = None
    display_name: str | None = None


class PasswordReset(BaseModel):
    temporary_password: str


class AdminSettings(BaseModel):
    registration_mode: RegistrationMode


class AuditEntry(BaseModel):
    id: int
    created_at: datetime
    actor_username: str | None
    action: str
    target_username: str | None
    details: dict[str, Any] | None


def view(user: User) -> AdminUserView:
    return AdminUserView.model_validate(user, from_attributes=True)


def get_target(db: SessionDep, user_id: str) -> User:
    """By its public id (step 33a): an internal number is never accepted."""
    user = db.exec(select(User).where(User.public_id == user_id)).first()
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("admin.account_not_found"))
    return user


Target = Annotated[User, Depends(get_target)]


def close_all_sessions(db: SessionDep, user_id: int) -> None:
    db.exec(delete(UserSession).where(col(UserSession.user_id) == user_id))


# --- accounts ----------------------------------------------------------------


@router.get("/users")
def list_users(
    db: SessionDep, q: Annotated[str | None, Query(max_length=100)] = None
) -> list[AdminUserView]:
    query = select(User).order_by(User.username_key)
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        query = query.where(
            or_(
                col(User.username_key).like(pattern),
                func.lower(User.display_name).like(pattern),
                func.lower(func.coalesce(User.email, "")).like(pattern),
            )
        )
    return [view(u) for u in db.exec(query).all()]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_account(payload: UserCreate, admin: AdminUser, db: SessionDep) -> UserCreated:
    temporary = generate_temporary_password()
    try:
        user = create_user(
            db,
            username=payload.username,
            display_name=payload.display_name,
            password=temporary,
            role=payload.role,
            email=payload.email,
        )
    except UserError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    user.must_change_password = True
    db.add(user)
    audit.record(db, "user.created", actor=admin, target=user, details={"role": user.role})
    db.refresh(user)
    return UserCreated(user=view(user), temporary_password=temporary)


@router.patch("/users/{user_id}")
def update_account(
    payload: UserUpdate, target: Target, admin: AdminUser, db: SessionDep
) -> AdminUserView:
    if payload.role is not None and payload.role != target.role:
        if target.role == Role.ADMIN and is_last_active_admin(db, target):
            raise HTTPException(status.HTTP_409_CONFLICT, t("admin.last_admin"))
        old_role = target.role
        target.role = payload.role
        db.add(target)
        action = "user.approved" if old_role == Role.PENDING else "user.role_changed"
        audit.record(
            db,
            action,
            actor=admin,
            target=target,
            details={"from": old_role, "to": payload.role},
            commit=False,
        )

    if payload.is_active is not None and payload.is_active != target.is_active:
        if not payload.is_active:
            if is_last_active_admin(db, target):
                raise HTTPException(status.HTTP_409_CONFLICT, t("admin.last_admin"))
            close_all_sessions(db, target.id)
        target.is_active = payload.is_active
        db.add(target)
        action = "user.reactivated" if payload.is_active else "user.deactivated"
        audit.record(db, action, actor=admin, target=target, commit=False)

    if payload.display_name is not None and payload.display_name.strip() != target.display_name:
        name = payload.display_name.strip()
        if not name or len(name) > 100:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                t("users.display_name_required"),
            )
        target.display_name = name
        db.add(target)
        audit.record(db, "user.renamed", actor=admin, target=target, commit=False)

    db.commit()
    db.refresh(target)
    return view(target)


@router.post("/users/{user_id}/reset-password")
def reset_password(target: Target, admin: AdminUser, db: SessionDep) -> PasswordReset:
    temporary = generate_temporary_password()
    try:
        target.password_hash = hash_password(temporary)
    except PasswordTooShortError as exc:  # pragma: no cover - generated passwords are long enough
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc
    target.must_change_password = True
    db.add(target)
    close_all_sessions(db, target.id)
    audit.record(db, "user.password_reset", actor=admin, target=target)
    return PasswordReset(temporary_password=temporary)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(target: Target, admin: AdminUser, db: SessionDep) -> None:
    if target.id == admin.id:
        raise HTTPException(status.HTTP_409_CONFLICT, t("admin.cannot_delete_self"))
    if is_last_active_admin(db, target):
        raise HTTPException(status.HTTP_409_CONFLICT, t("admin.last_admin"))
    # Personal data tables reference users.id with ON DELETE CASCADE: deleting the account
    # deletes everything that belongs to it.
    audit.record(
        db, "user.deleted", actor=admin, target=target, details={"role": target.role}, commit=False
    )
    db.delete(target)
    db.commit()
    remove_unused_files(db)  # the account's images
    remove_unused_avatars(db)
    remove_unused_documents(db)


# --- settings and journal ----------------------------------------------------


@router.get("/settings")
def get_settings(db: SessionDep) -> AdminSettings:
    return AdminSettings(registration_mode=registration_mode(db))


@router.patch("/settings")
def update_settings(payload: AdminSettings, admin: AdminUser, db: SessionDep) -> AdminSettings:
    old = registration_mode(db)
    if payload.registration_mode != old:
        set_setting(db, "registration_mode", payload.registration_mode.value)
        audit.record(
            db,
            "settings.registration_changed",
            actor=admin,
            details={"from": old, "to": payload.registration_mode},
        )
    return AdminSettings(registration_mode=registration_mode(db))


class DefaultModelSetting(BaseModel):
    """Both null: no default model (the first available model is offered)."""

    provider_id: int | None = None
    model_id: str | None = None


@router.get("/default-model")
def get_default_model_setting(db: SessionDep) -> DefaultModelSetting:
    chosen = default_model(db)
    return DefaultModelSetting(
        provider_id=chosen[0] if chosen else None, model_id=chosen[1] if chosen else None
    )


@router.put("/default-model")
def set_default_model(
    payload: DefaultModelSetting, admin: AdminUser, db: SessionDep
) -> DefaultModelSetting:
    model_id = (payload.model_id or "").strip()
    if payload.provider_id is None or not model_id:
        value = None
    else:
        if db.get(Provider, payload.provider_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, t("providers.not_found"))
        value = {"provider_id": payload.provider_id, "model_id": model_id}
    set_setting(db, "default_model", value)
    audit.record(db, "settings.default_model_changed", actor=admin, details={"model": value})
    return get_default_model_setting(db)


@router.get("/audit")
def audit_log(db: SessionDep, limit: Annotated[int, Query(ge=1, le=500)] = 100) -> list[AuditEntry]:
    records = db.exec(
        select(AuditLog)
        .order_by(col(AuditLog.created_at).desc(), col(AuditLog.id).desc())
        .limit(limit)
    ).all()
    return [
        AuditEntry(
            id=r.id,
            created_at=r.created_at,
            actor_username=r.actor_username,
            action=r.action,
            target_username=r.target_username,
            details=json.loads(r.details) if r.details else None,
        )
        for r in records
    ]
