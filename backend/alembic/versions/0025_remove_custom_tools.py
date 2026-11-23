"""remove the custom tools of step 32d (decision of the developer: advanced tools go
through MCP servers)

Revision ID: 0025
Revises: 0024
Create Date: 2026-11-22 12:00:00.000000

Drops the custom_tools table and the "custom_tool_allowed_hosts" setting, and forgets the
names of custom tools (perso_…) kept elsewhere: tool modes (app_settings "tool_modes"),
tools taken away from a model (model_settings, user_model_settings), tools always allowed in
a conversation (conversations.allowed_tools). Nothing else is touched: conversations and
messages stay as they are (past calls to a perso_ tool remain in the answers' metadata).
The database is backed up automatically before (data/backups, see llamatch/db.py).
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PREFIX = "perso_"


def _without_custom(names: list[str]) -> list[str] | None:
    kept = [n for n in names if not (isinstance(n, str) and n.startswith(PREFIX))]
    return kept or None


def _clean_name_lists(bind: sa.Connection, table: str, key: str, column: str) -> None:
    rows = bind.execute(
        sa.text(f"SELECT {key}, {column} FROM {table} WHERE {column} IS NOT NULL")
    ).all()
    for row_id, raw in rows:
        names = json.loads(raw) if isinstance(raw, str) else raw
        if not isinstance(names, list):
            continue
        kept = _without_custom(names)
        if kept != names:
            bind.execute(
                sa.text(f"UPDATE {table} SET {column} = :value WHERE {key} = :id"),
                {"value": None if kept is None else json.dumps(kept), "id": row_id},
            )


def upgrade() -> None:
    bind = op.get_bind()
    bind.execute(sa.text("DELETE FROM app_settings WHERE key = 'custom_tool_allowed_hosts'"))
    raw = bind.execute(sa.text("SELECT value FROM app_settings WHERE key = 'tool_modes'")).scalar()
    if raw is not None:
        modes = json.loads(raw)
        if isinstance(modes, dict):
            kept = {k: v for k, v in modes.items() if not k.startswith(PREFIX)}
            if kept != modes:
                bind.execute(
                    sa.text("UPDATE app_settings SET value = :value WHERE key = 'tool_modes'"),
                    {"value": json.dumps(kept)},
                )
    for table in ("model_settings", "user_model_settings"):
        _clean_name_lists(bind, table, "id", "excluded_tools")
    _clean_name_lists(bind, "conversations", "id", "allowed_tools")
    op.drop_table("custom_tools")


def downgrade() -> None:
    # The table comes back empty: its content is only in the backup made before the upgrade.
    op.create_table(
        "custom_tools",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=64), nullable=False, unique=True),
        sa.Column("description", sa.String(length=1000), nullable=False),
        sa.Column("parameters", sa.JSON(), nullable=False),
        sa.Column("method", sa.String(length=8), nullable=False, server_default="GET"),
        sa.Column("url_template", sa.String(length=2000), nullable=False),
        sa.Column("body_template", sa.Text(), nullable=True),
        sa.Column("secrets", sa.Text(), nullable=True),
        sa.Column("timeout", sa.Float(), nullable=False, server_default="15"),
        sa.Column("max_response_kb", sa.Integer(), nullable=False, server_default="512"),
        sa.Column("json_path", sa.String(length=200), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("visibility", sa.String(length=8), nullable=False, server_default="all"),
        sa.Column(
            "owner_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
