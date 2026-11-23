"""conversations: tools always allowed in this conversation (step 32b)

Revision ID: 0020
Revises: 0019
Create Date: 2026-11-20 23:30:00.000000

Adds one nullable JSON column (no table rebuild): names of the tools the user chose
« Toujours autoriser dans cette conversation » for.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.add_column(sa.Column("allowed_tools", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.drop_column("allowed_tools")
