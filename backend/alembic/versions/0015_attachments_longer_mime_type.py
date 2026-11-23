"""attachments: longer mime_type (Word and PowerPoint types are up to 73 characters)

Revision ID: 0015
Revises: 0014
Create Date: 2026-11-20 15:00:00.000000

SQLite rebuilds the attachments table (batch mode): nothing refers to it, and foreign keys are
off during migrations (see llamatch/db.py), so no row is lost.
"""

from collections.abc import Sequence

import sqlmodel
from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("attachments", schema=None) as batch_op:
        batch_op.alter_column(
            "mime_type",
            existing_type=sqlmodel.sql.sqltypes.AutoString(length=50),
            type_=sqlmodel.sql.sqltypes.AutoString(length=100),
            existing_nullable=False,
        )


def downgrade() -> None:
    with op.batch_alter_table("attachments", schema=None) as batch_op:
        batch_op.alter_column(
            "mime_type",
            existing_type=sqlmodel.sql.sqltypes.AutoString(length=100),
            type_=sqlmodel.sql.sqltypes.AutoString(length=50),
            existing_nullable=False,
        )
