"""structured cards (step 39a)

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-09 22:00:00.000000

One column is added, no table is rebuilt: conversations.cards_enabled (1 for every existing
conversation: on by default).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0032"
down_revision: str | None = "0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column("cards_enabled", sa.Boolean(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    with op.batch_alter_table("conversations") as batch:
        batch.drop_column("cards_enabled")
