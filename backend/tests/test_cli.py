import io

from sqlmodel import Session, select

from llamatch.cli import main
from llamatch.models import User
from llamatch.security import verify_password
from llamatch.users import create_user

OLD = "old-password-123"
NEW = "brand-new-password"


def run_cli(monkeypatch, capsys, stdin: str, *args: str) -> tuple[int, str]:
    monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    code = main(["reset-password", *args])
    return code, capsys.readouterr().out


def test_reset_password_non_interactive(app, monkeypatch, capsys):
    with Session(app.state.engine) as session:
        create_user(session, username="Admin", display_name="Admin", password=OLD)

    code, out = run_cli(monkeypatch, capsys, NEW + "\n", "--username", "admin", "--password-stdin")
    assert code == 0
    assert "modifié" in out

    with Session(app.state.engine) as session:
        user = session.exec(select(User)).one()
        assert verify_password(user.password_hash, NEW)
        assert not verify_password(user.password_hash, OLD)


def test_reset_password_unknown_user(app, monkeypatch, capsys):
    code, out = run_cli(monkeypatch, capsys, NEW + "\n", "--username", "ghost", "--password-stdin")
    assert code == 1
    assert "Aucun compte" in out


def test_reset_password_too_short(app, monkeypatch, capsys):
    with Session(app.state.engine) as session:
        create_user(session, username="admin", display_name="Admin", password=OLD)
    code, out = run_cli(monkeypatch, capsys, "short\n", "--username", "admin", "--password-stdin")
    assert code == 1
    assert "10 caractères" in out


def test_reset_password_without_database(monkeypatch, capsys):
    code, out = run_cli(monkeypatch, capsys, NEW + "\n", "--username", "admin", "--password-stdin")
    assert code == 1
    assert "Aucune base" in out
