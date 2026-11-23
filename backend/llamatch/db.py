"""SQLite engine, migrations and session helpers."""

import logging
import shutil
import sqlite3
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from fastapi import Request
from sqlalchemy import Engine, event, text
from sqlmodel import Session, create_engine

from llamatch.models import AppMeta

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parent.parent
SCHEMA_VERSION_KEY = "schema_version"
KEEP_BACKUPS = 5  # automatic backups kept in data/backups


def _set_sqlite_pragmas(dbapi_connection, _record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


def make_engine(database_url: str) -> Engine:
    engine = create_engine(database_url, connect_args={"check_same_thread": False})
    event.listen(engine, "connect", _set_sqlite_pragmas)
    return engine


def alembic_config(database_url: str) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    return cfg


def database_path(engine: Engine) -> Path | None:
    name = engine.url.database
    return Path(name) if name and name != ":memory:" else None


def backup_database(engine: Engine, label: str) -> Path | None:
    """Copies the database to data/backups/llamatch-<label>-<date>.db (SQLite backup API, safe
    while the database is open) and keeps only the last KEEP_BACKUPS copies."""
    path = database_path(engine)
    if path is None or not path.exists():
        return None
    folder = path.parent / "backups"
    folder.mkdir(exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f")
    target = folder / f"llamatch-{label}-{stamp}.db"
    source = sqlite3.connect(path)
    copy = sqlite3.connect(target)
    try:
        source.backup(copy)
    finally:
        copy.close()
        source.close()
    shutil.copymode(path, target)
    backups = sorted(folder.glob("llamatch-*.db"), key=lambda p: (p.stat().st_mtime_ns, p.name))
    for old in backups[:-KEEP_BACKUPS]:
        old.unlink()
    logger.info("Database backed up to %s", target)
    return target


def run_migrations(engine: Engine, revision: str = "head") -> str:
    """Upgrade the database to `revision` (latest by default) and record its version in
    app_meta.

    - An existing database is backed up first (data/backups) when a migration is pending.
    - Foreign keys are switched off while migrating: SQLite changes a table by rebuilding it,
      and dropping the old copy would otherwise run ON DELETE CASCADE (this deleted every
      message once, at step 20). They are checked, then switched back on, afterwards.
    """
    cfg = alembic_config(str(engine.url))
    target = ScriptDirectory.from_config(cfg).get_current_head() if revision == "head" else revision
    with engine.connect() as connection:
        current = MigrationContext.configure(connection).get_current_revision()
    if current is not None and current != target:
        backup_database(engine, f"{current}-vers-{target}")

    with engine.connect() as connection:
        # PRAGMA foreign_keys only works outside a transaction.
        connection.execution_options(isolation_level="AUTOCOMMIT")
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        connection.commit()
        try:
            connection.execution_options(isolation_level="SERIALIZABLE")
            with connection.begin():
                cfg.attributes["connection"] = connection
                command.upgrade(cfg, revision)
            broken = connection.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
            connection.commit()
        finally:
            connection.execution_options(isolation_level="AUTOCOMMIT")
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
            connection.commit()
    if broken:
        logger.error("Broken references after migrating: %s", broken)

    with engine.connect() as connection:
        revision = MigrationContext.configure(connection).get_current_revision() or ""
    with Session(engine) as session:
        session.merge(AppMeta(key=SCHEMA_VERSION_KEY, value=revision))
        session.commit()
    logger.info("Database schema at revision %s", revision)
    return revision


def check_database(engine: Engine) -> bool:
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception:
        logger.exception("Database check failed")
        return False
    return True


def get_session(request: Request) -> Iterator[Session]:
    """FastAPI dependency: one session per request."""
    with Session(request.app.state.engine) as session:
        yield session
