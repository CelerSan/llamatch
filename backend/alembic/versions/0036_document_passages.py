"""passages of the documents (step 45)

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-31 23:00:00.000000

Adds to `documents` how many passages it has, how many are indexed, and how they were made. The
passages themselves are in data/vectors/ (llamatch/vector_store.py). Existing documents are
indexed at the next start.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "documents", sa.Column("passages", sa.Integer(), nullable=False, server_default="0")
    )
    op.add_column(
        "documents", sa.Column("indexed", sa.Integer(), nullable=False, server_default="0")
    )
    op.add_column("documents", sa.Column("index_key", sa.String(length=400), nullable=True))


def downgrade() -> None:
    op.drop_column("documents", "index_key")
    op.drop_column("documents", "indexed")
    op.drop_column("documents", "passages")
