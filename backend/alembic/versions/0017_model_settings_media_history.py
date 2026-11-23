"""model settings: media of older messages (null = machine-wide choice)

Revision ID: 0017
Revises: 0016
Create Date: 2026-11-20 20:00:00.000000

Adds one nullable column (no table rebuild).
"""

from collections.abc import Sequence

import sqlalchemy as sa
import sqlmodel
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("model_settings", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("media_history", sqlmodel.sql.sqltypes.AutoString(length=10), nullable=True)
        )


def downgrade() -> None:
    with op.batch_alter_table("model_settings", schema=None) as batch_op:
        batch_op.drop_column("media_history")
