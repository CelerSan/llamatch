"""search index (FTS5) over messages and titles, pinned conversations (step 69)

Revision ID: 0041
Revises: 0040
Create Date: 2027-01-01 02:00:00.000000

Nothing existing changes: a new column (off for every conversation) and two index tables,
filled from what is already there. They hold no copy of the texts ("external content"): SQL
triggers keep them up to date, whatever writes to the tables.

WARNING for later migrations: rebuilding `messages` or `conversations` (batch_alter_table
with anything else than add_column) drops their triggers. Create them again afterwards
(tests/test_search.py checks they are there).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0041"
down_revision: str | None = "0040"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

INDEXED = (("messages", "content"), ("conversations", "title"))


def upgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column("pinned", sa.Boolean(), nullable=False, server_default="0"),
    )
    for table, column in INDEXED:
        index = f"{table}_fts"
        add = f"INSERT INTO {index}(rowid, {column}) VALUES (new.id, new.{column})"
        remove = (
            f"INSERT INTO {index}({index}, rowid, {column}) VALUES ('delete', old.id, old.{column})"
        )
        # Accents and case ignored; prefixes indexed (the last word is often being typed).
        op.execute(
            f"CREATE VIRTUAL TABLE {index} USING fts5({column}, content='{table}', "
            "content_rowid='id', tokenize='unicode61 remove_diacritics 2', prefix='2 3')"
        )
        op.execute(f"INSERT INTO {index}({index}) VALUES ('rebuild')")
        op.execute(f"CREATE TRIGGER {index}_insert AFTER INSERT ON {table} BEGIN {add}; END")
        op.execute(f"CREATE TRIGGER {index}_delete AFTER DELETE ON {table} BEGIN {remove}; END")
        op.execute(
            f"CREATE TRIGGER {index}_update AFTER UPDATE OF {column} ON {table} "
            f"WHEN old.{column} IS NOT new.{column} BEGIN {remove}; {add}; END"
        )


def downgrade() -> None:
    for table, _ in INDEXED:
        for event in ("insert", "delete", "update"):
            op.execute(f"DROP TRIGGER {table}_fts_{event}")
        op.execute(f"DROP TABLE {table}_fts")
    with op.batch_alter_table("conversations") as batch:
        batch.drop_column("pinned")
