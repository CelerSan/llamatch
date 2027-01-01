"""User accounts: creation, lookup and password changes."""

import re
import secrets

from sqlmodel import Session, func, select

from llamatch.i18n import t
from llamatch.models import Role, User
from llamatch.security import hash_password
from llamatch.workspaces import personal_workspace

USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9._-]{3,32}$")


class UserError(ValueError):
    """Invalid user data; the message is shown to the user (French)."""


class UsernameTakenError(UserError):
    def __init__(self) -> None:
        super().__init__(t("users.username_taken"))


def normalize_username(username: str) -> str:
    return username.strip().lower()


def validate_username(username: str) -> str:
    username = username.strip()
    if not USERNAME_PATTERN.fullmatch(username):
        raise UserError(t("users.username_rules"))
    return username


def count_users(session: Session) -> int:
    return session.exec(select(func.count()).select_from(User)).one()


def get_user_by_username(session: Session, username: str) -> User | None:
    key = normalize_username(username)
    return session.exec(select(User).where(User.username_key == key)).first()


def create_user(
    session: Session,
    *,
    username: str,
    display_name: str,
    password: str,
    role: Role = Role.USER,
    email: str | None = None,
) -> User:
    username = validate_username(username)
    display_name = display_name.strip()
    if not display_name or len(display_name) > 100:
        raise UserError(t("users.display_name_required"))
    if get_user_by_username(session, username) is not None:
        raise UsernameTakenError()
    user = User(
        username=username,
        username_key=normalize_username(username),
        display_name=display_name,
        email=(email or "").strip() or None,
        password_hash=hash_password(password),
        role=role,
    )
    session.add(user)
    session.flush()  # gives user.id
    session.add(personal_workspace(user.id))  # every account has a workspace (step 40)
    session.commit()
    session.refresh(user)
    return user


def set_password(session: Session, user: User, password: str) -> None:
    user.password_hash = hash_password(password)
    user.must_change_password = False
    session.add(user)
    session.commit()


def generate_temporary_password() -> str:
    """A readable one-time password, e.g. 'kq7m-x2pd-9fvh' (14 characters)."""
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"  # no look-alikes (0/o, 1/l/i)
    groups = ["".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(3)]
    return "-".join(groups)


def count_active_admins(session: Session) -> int:
    query = select(func.count()).select_from(User).where(User.role == Role.ADMIN, User.is_active)
    return session.exec(query).one()


def is_last_active_admin(session: Session, user: User) -> bool:
    return user.role == Role.ADMIN and user.is_active and count_active_admins(session) <= 1
