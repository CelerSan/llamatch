"""conversations: reasoning level chosen in the composer (step 32d, developer's request)

Revision ID: 0024
Revises: 0023
Create Date: 2026-11-21 15:00:00.000000

One nullable column (no table rebuild): off | low | medium | high; null = automatic.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.add_column(sa.Column("reasoning_level", sa.String(length=8), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.drop_column("reasoning_level")
