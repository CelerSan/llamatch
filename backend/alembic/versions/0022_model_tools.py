"""tools attributed to each model (complement of step 32b, done with step 32d)

Revision ID: 0022
Revises: 0021
Create Date: 2026-11-21 10:00:00.000000

Names of the tools taken away from a model: by an administrator for everyone
(model_settings), by a user for themselves (user_model_settings). Null: every tool.
Two nullable columns, no table rebuild.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for table in ("model_settings", "user_model_settings"):
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.add_column(sa.Column("excluded_tools", sa.JSON(), nullable=True))


def downgrade() -> None:
    for table in ("model_settings", "user_model_settings"):
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.drop_column("excluded_tools")
