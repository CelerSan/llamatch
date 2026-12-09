"""visuals drawn in the answers (step 36a)

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-09 15:00:00.000000

One column is added, no table is rebuilt: conversations.visuals_enabled (1 for every existing
conversation: on by default). Visuals themselves are kept in the answers' text.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0030"
down_revision: str | None = "0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column("visuals_enabled", sa.Boolean(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    with op.batch_alter_table("conversations") as batch:
        batch.drop_column("visuals_enabled")
