"""First-run setup: creates the very first account, which is always an administrator,
and logs it in.

Step 33b: while no account exists, anyone reaching Llamatch could create that administrator.
A setup code is therefore asked: written in the server's log at start-up (`make prod-logs`,
`docker logs`), or chosen with LLAMATCH_SETUP_CODE. Only one setup can run at a time, so two
simultaneous requests never create two administrators."""

import logging
import secrets
import threading

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel
from sqlmodel import Session

from llamatch.api.schemas import UserPublic
from llamatch.auth import SessionDep, client_ip, open_session
from llamatch.config import get_settings
from llamatch.i18n import t
from llamatch.models import Role
from llamatch.security import PasswordTooShortError
from llamatch.users import UserError, count_users, create_user, generate_temporary_password

logger = logging.getLogger("llamatch.setup")

public_router = APIRouter(prefix="/setup", tags=["setup"])

_setup_lock = threading.Lock()


class SetupStatus(BaseModel):
    needs_setup: bool


class SetupRequest(BaseModel):
    username: str
    display_name: str
    password: str
    email: str | None = None
    setup_code: str = ""


def prepare_setup_code(db: Session) -> str | None:
    """The code the setup asks for, written in the log; None once an account exists."""
    if count_users(db) > 0:
        return None
    configured = get_settings().setup_code.strip()
    code = configured or generate_temporary_password()
    if configured:
        logger.warning("Aucun compte : code d'installation fixé par LLAMATCH_SETUP_CODE.")
    else:
        logger.warning(
            "Aucun compte : pour créer l'administrateur, saisis le code d'installation %s", code
        )
    return code


@public_router.get("/status")
def setup_status(db: SessionDep) -> SetupStatus:
    return SetupStatus(needs_setup=count_users(db) == 0)


@public_router.post("", status_code=status.HTTP_201_CREATED)
def run_setup(
    payload: SetupRequest, request: Request, response: Response, db: SessionDep
) -> UserPublic:
    with _setup_lock:
        if count_users(db) > 0:
            raise HTTPException(status.HTTP_409_CONFLICT, t("setup.already_done"))
        limiter = request.app.state.login_limiter
        key = f"setup:{client_ip(request)}"
        if limiter.retry_after([key]):
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, t("common.too_many_attempts"))
        expected = getattr(request.app.state, "setup_code", None) or prepare_setup_code(db)
        request.app.state.setup_code = expected
        if not expected or not secrets.compare_digest(
            payload.setup_code.strip().lower().encode(), expected.lower().encode()
        ):
            limiter.record_failure([key])
            raise HTTPException(status.HTTP_403_FORBIDDEN, t("setup.wrong_code"))
        try:
            user = create_user(
                db,
                username=payload.username,
                display_name=payload.display_name,
                password=payload.password,
                email=payload.email,
                role=Role.ADMIN,
            )
        except (UserError, PasswordTooShortError) as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
        request.app.state.setup_code = None
        open_session(db, user, request, response)
        return UserPublic.model_validate(user)
