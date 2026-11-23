"""Sessions, login rate limiting, CSRF origin check and the current_user / require_admin
dependencies."""

import hashlib
import secrets
import threading
import time
from collections import defaultdict, deque
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status
from sqlmodel import Session, col, delete, select
from starlette.types import ASGIApp, Receive, Scope, Send

from llamatch.config import get_settings
from llamatch.db import get_session
from llamatch.i18n import t
from llamatch.models import Role, User, UserSession, utc_now

COOKIE_NAME = "llamatch_session"
# Refresh last_seen_at / expiry at most this often, to avoid a database write per request.
RENEW_EVERY = timedelta(minutes=5)

SessionDep = Annotated[Session, Depends(get_session)]


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def as_utc(value: datetime) -> datetime:
    """SQLite drops time zones: stored values are UTC."""
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def session_lifetime() -> timedelta:
    return timedelta(days=get_settings().session_days)


def set_session_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=int(session_lifetime().total_seconds()),
        httponly=True,
        samesite="strict",
        secure=settings.cookie_secure,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        COOKIE_NAME, httponly=True, samesite="strict", secure=settings.cookie_secure, path="/"
    )


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def open_session(db: Session, user: User, request: Request, response: Response) -> UserSession:
    """Creates a session for `user` and sets the cookie on `response`."""
    token = secrets.token_urlsafe(32)
    now = utc_now()
    record = UserSession(
        user_id=user.id,
        token_hash=hash_token(token),
        created_at=now,
        last_seen_at=now,
        expires_at=now + session_lifetime(),
        ip=client_ip(request),
        user_agent=(request.headers.get("user-agent") or "")[:300] or None,
    )
    db.add(record)
    db.exec(delete(UserSession).where(col(UserSession.expires_at) < now))
    db.commit()
    db.refresh(record)
    set_session_cookie(response, token)
    return record


def close_other_sessions(db: Session, user_id: int, keep_session_id: int | None) -> None:
    query = delete(UserSession).where(col(UserSession.user_id) == user_id)
    if keep_session_id is not None:
        query = query.where(col(UserSession.id) != keep_session_id)
    db.exec(query)
    db.commit()


def _unauthorized() -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, t("auth.login_required"))


# What a pending account may do: see who it is, and log out.
PENDING_ALLOWED = {("GET", "/api/auth/me"), ("POST", "/api/auth/logout")}
# What an account whose password was reset by an admin may do, until it picks a new one.
MUST_CHANGE_ALLOWED = PENDING_ALLOWED | {("POST", "/api/auth/me/password")}


def _check_restricted_account(request: Request, user: User) -> None:
    route = (request.method, request.url.path)
    if user.role == Role.PENDING and route not in PENDING_ALLOWED:
        raise HTTPException(status.HTTP_403_FORBIDDEN, t("auth.pending"))
    if user.must_change_password and route not in MUST_CHANGE_ALLOWED:
        raise HTTPException(status.HTTP_403_FORBIDDEN, t("auth.must_change_password"))


def current_session(request: Request, response: Response, db: SessionDep) -> UserSession:
    """Validates the session cookie; renews the session when it is used."""
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise _unauthorized()
    record = db.exec(select(UserSession).where(UserSession.token_hash == hash_token(token))).first()
    now = utc_now()
    if record is None:
        raise _unauthorized()
    if as_utc(record.expires_at) <= now:
        db.delete(record)
        db.commit()
        raise _unauthorized()
    user = db.get(User, record.user_id)
    if user is None or not user.is_active:
        raise _unauthorized()
    _check_restricted_account(request, user)
    if now - as_utc(record.last_seen_at) >= RENEW_EVERY:
        record.last_seen_at = now
        record.expires_at = now + session_lifetime()
        db.add(record)
        db.commit()
        db.refresh(record)
        set_session_cookie(response, token)
    request.state.session = record
    request.state.user = user
    return record


def current_user(request: Request, _session: Annotated[UserSession, Depends(current_session)]):
    return request.state.user


CurrentUser = Annotated[User, Depends(current_user)]
CurrentSession = Annotated[UserSession, Depends(current_session)]


def require_admin(user: CurrentUser) -> User:
    if user.role != Role.ADMIN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, t("auth.admins_only"))
    return user


AdminUser = Annotated[User, Depends(require_admin)]


# --- login rate limiting -----------------------------------------------------


class LoginRateLimiter:
    """After `max_failures` failed logins within `window` seconds for the same username
    or the same IP, further attempts are refused until the oldest failure expires."""

    def __init__(
        self,
        max_failures: int = 5,
        window: float = 15 * 60,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.max_failures = max_failures
        self.window = window
        self.clock = clock
        self._failures: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> deque[float]:
        failures = self._failures[key]
        while failures and now - failures[0] >= self.window:
            failures.popleft()
        return failures

    def retry_after(self, keys: list[str]) -> int:
        """Seconds to wait before a new attempt (0 = allowed)."""
        now = self.clock()
        wait = 0.0
        with self._lock:
            for key in keys:
                failures = self._prune(key, now)
                if len(failures) >= self.max_failures:
                    wait = max(wait, self.window - (now - failures[0]))
        return int(wait) + (1 if wait % 1 else 0)

    def record_failure(self, keys: list[str]) -> None:
        now = self.clock()
        with self._lock:
            for key in keys:
                self._prune(key, now).append(now)

    def reset(self, key: str) -> None:
        with self._lock:
            self._failures.pop(key, None)


# --- CSRF protection -----------------------------------------------------------

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


class OriginCheckMiddleware:
    """Refuses modifying /api requests whose Origin header is a foreign site.

    Browsers always send Origin on such requests; tools like curl send none and are allowed
    (they cannot carry a victim's cookie anyway)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] == "http"
            and scope["method"] in UNSAFE_METHODS
            and scope["path"].startswith("/api/")
        ):
            headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope["headers"]}
            origin = headers.get("origin")
            if origin is not None and not self._allowed(origin, headers.get("host", ""), scope):
                response = _json_response(403, t("auth.foreign_origin"))
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)

    @staticmethod
    def _allowed(origin: str, host: str, scope: Scope) -> bool:
        # Compare host:port only: behind the HTTPS dev server the browser's Origin is
        # https://… while the proxied request reaches the backend over plain HTTP.
        origin_host = origin.split("://", 1)[-1].rstrip("/").lower()
        if host and origin_host == host.lower():
            return True
        return origin in get_settings().allowed_origins


def _json_response(status_code: int, detail: str):
    from fastapi.responses import JSONResponse

    return JSONResponse(status_code=status_code, content={"detail": detail})
