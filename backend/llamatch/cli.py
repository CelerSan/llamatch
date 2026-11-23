"""Command-line rescue tools, run on the machine only (`make reset-password`).

Usage:
    python -m llamatch.cli reset-password                       # interactive
    python -m llamatch.cli reset-password --username NAME --password-stdin
"""

import argparse
import getpass
import sys

from sqlmodel import Session

from llamatch.config import get_settings
from llamatch.db import make_engine, run_migrations
from llamatch.security import PasswordTooShortError, check_password_rules
from llamatch.users import get_user_by_username, set_password


def _ask_new_password() -> str:
    while True:
        password = getpass.getpass("Nouveau mot de passe : ")
        try:
            check_password_rules(password)
        except PasswordTooShortError as exc:
            print(exc)
            continue
        if getpass.getpass("Confirme le mot de passe : ") != password:
            print("Les deux mots de passe sont différents, recommence.")
            continue
        return password


def reset_password(args: argparse.Namespace) -> int:
    settings = get_settings()
    if not settings.database_path.exists():
        print("Aucune base de données : lance d'abord Llamatch une fois (make dev).")
        return 1
    engine = make_engine(settings.database_url)
    run_migrations(engine)
    try:
        with Session(engine) as session:
            username = args.username or input("Identifiant du compte : ").strip()
            user = get_user_by_username(session, username)
            if user is None:
                print(f"Aucun compte avec l'identifiant « {username} ».")
                return 1
            if args.password_stdin:
                password = sys.stdin.readline().rstrip("\n")
            else:
                password = _ask_new_password()
            try:
                set_password(session, user, password)
            except PasswordTooShortError as exc:
                print(exc)
                return 1
            print(f"✅ Mot de passe de « {user.username} » modifié.")
            return 0
    finally:
        engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="llamatch.cli", description="Outils de secours Llamatch")
    commands = parser.add_subparsers(dest="command", required=True)
    reset = commands.add_parser("reset-password", help="change le mot de passe d'un compte")
    reset.add_argument("--username", help="identifiant du compte")
    reset.add_argument(
        "--password-stdin",
        action="store_true",
        help="lit le nouveau mot de passe sur l'entrée standard (mode non interactif)",
    )
    args = parser.parse_args(argv)
    if args.command == "reset-password":
        return reset_password(args)
    return 2


if __name__ == "__main__":
    sys.exit(main())
