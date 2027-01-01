"""Alembic environment: uses the SQLModel metadata and the Llamatch database URL."""

from alembic import context
from sqlmodel import SQLModel

import llamatch.models  # noqa: F401  (registers every table on SQLModel.metadata)
from llamatch.config import get_settings
from llamatch.db import make_engine

config = context.config
target_metadata = SQLModel.metadata


def include_name(name, type_, _parents) -> bool:
    """The search index (step 69) is made of SQLite's own tables, not described by a model."""
    return not (type_ == "table" and name and "_fts" in name)


def database_url() -> str:
    return config.get_main_option("sqlalchemy.url") or get_settings().database_url


def run_migrations_offline() -> None:
    context.configure(
        url=database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        render_as_batch=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connection = config.attributes.get("connection")
    if connection is not None:
        _run(connection)
        return
    engine = make_engine(database_url())
    with engine.connect() as conn:
        _run(conn)
        conn.commit()
    engine.dispose()


def _run(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        render_as_batch=True,
        include_name=include_name,
    )
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
