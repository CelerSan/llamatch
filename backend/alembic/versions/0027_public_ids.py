"""public ids of conversations and accounts (step 33a)

Revision ID: 0027
Revises: 0026
Create Date: 2026-11-22 18:00:00.000000

conversations and users get a public_id column: 12 random letters and digits, shown in
addresses and in the API instead of the internal number. No table rebuild: the column is
added, every existing row receives its id, then a unique index is created.
"""

import secrets
import string
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ALPHABET = string.ascii_letters + string.digits  # as llamatch.models.new_public_id
TABLES = ("conversations", "users")


def new_public_id() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(12))


def upgrade() -> None:
    bind = op.get_bind()
    for table in TABLES:
        op.add_column(table, sa.Column("public_id", sa.String(length=12), nullable=True))
        used: set[str] = set()
        for (row_id,) in bind.execute(sa.text(f"SELECT id FROM {table}")).all():
            public_id = new_public_id()
            while public_id in used:
                public_id = new_public_id()
            used.add(public_id)
            bind.execute(
                sa.text(f"UPDATE {table} SET public_id = :p WHERE id = :id"),
                {"p": public_id, "id": row_id},
            )
        op.create_index(f"ix_{table}_public_id", table, ["public_id"], unique=True)


def downgrade() -> None:
    for table in TABLES:
        op.drop_index(f"ix_{table}_public_id", table_name=table)
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.drop_column("public_id")
