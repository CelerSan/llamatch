"""Password hashing with Argon2 (argon2-cffi). Plain passwords are never stored nor logged.

Step 33b: each hash takes 64 MiB of memory; at most HASH_SLOTS run together, and a password
longer than MAX_PASSWORD_LENGTH is never hashed, so that a flood of logins cannot exhaust the
server's memory."""

import threading

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from llamatch.i18n import t

MIN_PASSWORD_LENGTH = 10
MAX_PASSWORD_LENGTH = 1024
HASH_SLOTS = 4
_slots = threading.BoundedSemaphore(HASH_SLOTS)

_hasher = PasswordHasher()


class PasswordTooShortError(ValueError):
    def __init__(self) -> None:
        super().__init__(t("users.password_too_short", min=MIN_PASSWORD_LENGTH))


class PasswordTooLongError(PasswordTooShortError):
    """A subclass: every place that refuses a too short password refuses this one too."""

    def __init__(self) -> None:
        ValueError.__init__(self, t("users.password_too_long", max=MAX_PASSWORD_LENGTH))


def check_password_rules(password: str) -> None:
    if len(password) < MIN_PASSWORD_LENGTH:
        raise PasswordTooShortError()
    if len(password) > MAX_PASSWORD_LENGTH:
        raise PasswordTooLongError()


def hash_password(password: str) -> str:
    check_password_rules(password)
    with _slots:
        return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    if len(password) > MAX_PASSWORD_LENGTH:
        return False
    try:
        with _slots:
            return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False
