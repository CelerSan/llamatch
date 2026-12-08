"""artifacts detected in the model's answers (step 34)

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-08 12:00:00.000000

Two columns are added, no table is rebuilt:
- conversations.artifacts_enabled (1 for every existing conversation: on by default);
- artifact_versions.incomplete (0 for every existing version).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column("artifacts_enabled", sa.Boolean(), nullable=False, server_default="1"),
    )
    op.add_column(
        "artifact_versions",
        sa.Column("incomplete", sa.Boolean(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    with op.batch_alter_table("artifact_versions") as batch:
        batch.drop_column("incomplete")
    with op.batch_alter_table("conversations") as batch:
        batch.drop_column("artifacts_enabled")
