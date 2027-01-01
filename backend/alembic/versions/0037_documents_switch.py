"""« Documents » switch of a conversation (step 48)

Revision ID: 0037
Revises: 0036
Create Date: 2026-12-31 23:30:00.000000

One column is added, no table is rebuilt: conversations.documents_enabled (1 for every existing
conversation: it changes nothing while its workspace has no document).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0037"
down_revision: str | None = "0036"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column("documents_enabled", sa.Boolean(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    with op.batch_alter_table("conversations") as batch:
        batch.drop_column("documents_enabled")
