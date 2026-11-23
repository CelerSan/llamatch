"""MCP servers (step 32c) and the « Outils MCP » switch of each conversation

Revision ID: 0021
Revises: 0020
Create Date: 2026-11-21 00:00:00.000000

New table mcp_servers; conversations gets one column (no table rebuild).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "mcp_servers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=60), nullable=False, unique=True),
        sa.Column("transport", sa.String(length=20), nullable=False, server_default="auto"),
        sa.Column("url", sa.String(length=2000), nullable=True),
        sa.Column("command", sa.String(length=500), nullable=True),
        sa.Column("args", sa.JSON(), nullable=True),
        sa.Column("secrets", sa.Text(), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("detected_transport", sa.String(length=20), nullable=True),
        sa.Column("detected_url", sa.String(length=2000), nullable=True),
        sa.Column("tools", sa.JSON(), nullable=True),
        sa.Column("disabled_tools", sa.JSON(), nullable=True),
        sa.Column("errors", sa.JSON(), nullable=True),
        sa.Column("tools_updated_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("mcp_enabled", sa.Boolean(), nullable=False, server_default="0")
        )


def downgrade() -> None:
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.drop_column("mcp_enabled")
    op.drop_table("mcp_servers")
