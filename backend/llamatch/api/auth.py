"""Login, logout, "my account" and session management."""

from datetime import datetime

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel
from sqlmodel import select

from llamatch import audit
from llamatch.api.schemas import UserPublic
from llamatch.app_settings import RegistrationMode, registration_mode
from llamatch.auth import (
    CurrentSession,
    CurrentUser,
    LoginRateLimiter,
    SessionDep,
    as_utc,
    clear_session_cookie,
    client_ip,
    close_other_sessions,
    open_session,
)
from llamatch.i18n import t
from llamatch.models import Role, UserSession, utc_now
from llamatch.security import PasswordTooShortError, hash_password, verify_password
from llamatch.users import UserError, create_user, get_user_by_username, normalize_username

# Public routes (no session required).
public_router = APIRouter(prefix="/auth", tags=["auth"])
# Routes that require a session (mounted on the protected router).
router = APIRouter(prefix="/auth", tags=["auth"])

# Verified when the username does not exist, so both cases take the same time.
_DUMMY_HASH = hash_password("dummy-password-for-timing")


class LoginRequest(BaseModel):
    username: str
    password: str


class ProfileUpdate(BaseModel):
    display_name: str


class PasswordChange(BaseModel):
    current_password: str
    new_password: str


class SessionInfo(BaseModel):
    id: int
    created_at: datetime
    last_seen_at: datetime
    expires_at: datetime
    ip: str | None
    user_agent: str | None
    current: bool


def _limiter(request: Request) -> LoginRateLimiter:
    return request.app.state.login_limiter


@public_router.post("/login")
def login(
    payload: LoginRequest, request: Request, response: Response, db: SessionDep
) -> UserPublic:
    limiter = _limiter(request)
    user_key = f"user:{normalize_username(payload.username)}"
    keys = [user_key, f"ip:{client_ip(request)}"]
    wait = limiter.retry_after(keys)
    if wait:
        minutes = max(1, (wait + 59) // 60)
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            t("auth.too_many_attempts", count=minutes),
            headers={"Retry-After": str(wait)},
        )

    user = get_user_by_username(db, payload.username)
    password_ok = verify_password(user.password_hash if user else _DUMMY_HASH, payload.password)
    if user is None or not password_ok or not user.is_active:
        limiter.record_failure(keys)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, t("auth.invalid_credentials"))
    # A pending account may log in: it then only sees the "waiting for approval" page.

    limiter.reset(user_key)
    user.last_login_at = utc_now()
    db.add(user)
    open_session(db, user, request, response)
    db.refresh(user)
    return UserPublic.model_validate(user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(session: CurrentSession, db: SessionDep, response: Response) -> None:
    record = db.get(UserSession, session.id)
    if record is not None:
        db.delete(record)
        db.commit()
    clear_session_cookie(response)


@router.get("/me")
def me(user: CurrentUser) -> UserPublic:
    return UserPublic.model_validate(user)


@router.patch("/me")
def update_me(payload: ProfileUpdate, user: CurrentUser, db: SessionDep) -> UserPublic:
    display_name = payload.display_name.strip()
    if not display_name or len(display_name) > 100:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t("users.display_name_required"),
        )
    user.display_name = display_name
    db.add(user)
    db.commit()
    db.refresh(user)
    return UserPublic.model_validate(user)


@router.post("/me/password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(
    payload: PasswordChange, user: CurrentUser, session: CurrentSession, db: SessionDep
) -> None:
    if not verify_password(user.password_hash, payload.current_password):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, t("auth.wrong_current_password"))
    try:
        user.password_hash = hash_password(payload.new_password)
    except PasswordTooShortError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    user.must_change_password = False
    db.add(user)
    db.commit()
    close_other_sessions(db, user.id, keep_session_id=session.id)


@router.get("/sessions")
def list_sessions(user: CurrentUser, session: CurrentSession, db: SessionDep) -> list[SessionInfo]:
    now = utc_now()
    records = db.exec(
        select(UserSession)
        .where(UserSession.user_id == user.id)
        .order_by(UserSession.last_seen_at.desc())
    ).all()
    return [
        SessionInfo(
            id=r.id,
            created_at=r.created_at,
            last_seen_at=r.last_seen_at,
            expires_at=r.expires_at,
            ip=r.ip,
            user_agent=r.user_agent,
            current=r.id == session.id,
        )
        for r in records
        if as_utc(r.expires_at) > now
    ]


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def close_session(session_id: int, user: CurrentUser, db: SessionDep) -> None:
    record = db.get(UserSession, session_id)
    if record is None or record.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("auth.session_not_found"))
    db.delete(record)
    db.commit()


# --- self-registration -------------------------------------------------------


class RegistrationInfo(BaseModel):
    mode: RegistrationMode


class RegisterRequest(BaseModel):
    username: str
    display_name: str
    password: str
    email: str | None = None


@public_router.get("/registration")
def registration_info(db: SessionDep) -> RegistrationInfo:
    return RegistrationInfo(mode=registration_mode(db))


@public_router.post("/register", status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest, request: Request, response: Response, db: SessionDep
) -> UserPublic:
    mode = registration_mode(db)
    if mode == RegistrationMode.CLOSED:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            t("auth.registration_closed"),
        )
    # Same throttling as failed logins: limits account spamming from one address.
    limiter = _limiter(request)
    ip_key = f"register:{client_ip(request)}"
    if limiter.retry_after([ip_key]):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, t("auth.too_many_registrations"))
    try:
        user = create_user(
            db,
            username=payload.username,
            display_name=payload.display_name,
            password=payload.password,
            email=payload.email,
            role=Role.PENDING if mode == RegistrationMode.APPROVAL else Role.USER,
        )
    except (UserError, PasswordTooShortError) as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    limiter.record_failure([ip_key])
    audit.record(db, "user.registered", actor=user, target=user, details={"role": user.role})
    open_session(db, user, request, response)
    return UserPublic.model_validate(user)
