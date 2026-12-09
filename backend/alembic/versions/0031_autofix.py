"""automatic correction of artifacts (step 36b)

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-09 18:00:00.000000

One column is added, no table is rebuilt: conversations.autofix_enabled (1 for every existing
conversation: on by default).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0031"
down_revision: str | None = "0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column("autofix_enabled", sa.Boolean(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    with op.batch_alter_table("conversations") as batch:
        batch.drop_column("autofix_enabled")
