import pytest
from sqlmodel import select

from llamatch.models import Role, User
from llamatch.security import (
    MIN_PASSWORD_LENGTH,
    PasswordTooShortError,
    hash_password,
    verify_password,
)
from llamatch.users import UserError, UsernameTakenError, create_user, get_user_by_username

PASSWORD = "correct-horse-battery"


def test_password_is_hashed_with_argon2_and_verifiable():
    stored = hash_password(PASSWORD)
    assert PASSWORD not in stored
    assert stored.startswith("$argon2id$")
    assert verify_password(stored, PASSWORD)
    assert not verify_password(stored, "wrong-password-123")
    assert not verify_password("not-a-hash", PASSWORD)


def test_password_minimum_length():
    with pytest.raises(PasswordTooShortError):
        hash_password("x" * (MIN_PASSWORD_LENGTH - 1))
    assert hash_password("x" * MIN_PASSWORD_LENGTH)


def test_created_user_never_stores_plain_password(db_session):
    create_user(db_session, username="alice", display_name="Alice", password=PASSWORD)
    stored = db_session.exec(select(User)).one()
    assert stored.password_hash != PASSWORD
    assert PASSWORD not in stored.password_hash
    assert verify_password(stored.password_hash, PASSWORD)
    assert stored.role == Role.USER
    assert stored.is_active
    assert stored.created_at is not None
    assert stored.last_login_at is None


@pytest.mark.parametrize("duplicate", ["alice", "ALICE", "Alice", " alice "])
def test_duplicate_username_is_refused_whatever_the_case(db_session, duplicate):
    create_user(db_session, username="Alice", display_name="Alice", password=PASSWORD)
    with pytest.raises(UsernameTakenError):
        create_user(db_session, username=duplicate, display_name="Autre", password=PASSWORD)


def test_lookup_is_case_insensitive(db_session):
    create_user(db_session, username="Alice", display_name="Alice", password=PASSWORD)
    assert get_user_by_username(db_session, "aLiCe").username == "Alice"


@pytest.mark.parametrize("username", ["ab", "a" * 33, "with space", "émile", ""])
def test_invalid_usernames(db_session, username):
    with pytest.raises(UserError):
        create_user(db_session, username=username, display_name="X", password=PASSWORD)
