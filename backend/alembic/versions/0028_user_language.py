"""user preferences: language of the interface (step 33e)

Revision ID: 0028
Revises: 0027
Create Date: 2026-11-23 12:00:00.000000

user_preferences gets a language column: "auto" (the browser's language) or a language code
("fr", "en"…). No table rebuild: the column is added with "auto" for every existing row.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0028"
down_revision: str | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "user_preferences",
        sa.Column("language", sa.String(length=16), nullable=False, server_default="auto"),
    )


def downgrade() -> None:
    with op.batch_alter_table("user_preferences") as batch:
        batch.drop_column("language")
