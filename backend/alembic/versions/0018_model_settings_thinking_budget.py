"""model settings: reasoning budget for Anthropic and Google (null = none)

Revision ID: 0018
Revises: 0017
Create Date: 2026-11-20 22:00:00.000000

Adds one nullable column (no table rebuild).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("model_settings", schema=None) as batch_op:
        batch_op.add_column(sa.Column("thinking_budget", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("model_settings", schema=None) as batch_op:
        batch_op.drop_column("thinking_budget")
