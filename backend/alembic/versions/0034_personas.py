"""personas (step 42)

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-31 21:00:00.000000

Creates `personas` and adds conversations.persona_id. `conversations` is rebuilt once (SQLite
cannot add a foreign key to a table): foreign keys are off during migrations (see
llamatch.db.run_migrations), so no message is lost.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0034"
down_revision: str | None = "0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FK_NAME = "fk_conversations_persona_id_personas"


def upgrade() -> None:
    op.create_table(
        "personas",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("public_id", sa.String(length=12), nullable=False),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "workspace_id",
            sa.Integer(),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("avatar", sa.String(length=100), nullable=True),
        sa.Column(
            "provider_id",
            sa.Integer(),
            sa.ForeignKey("providers.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("model", sa.String(length=300), nullable=False),
        sa.Column("system_prompt", sa.Text(), nullable=True),
        sa.Column("temperature", sa.Float(), nullable=True),
        sa.Column("top_p", sa.Float(), nullable=True),
        sa.Column("max_tokens", sa.Integer(), nullable=True),
        sa.Column("allowed_tools", sa.JSON(), nullable=True),
        sa.Column("tool_modes", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_personas_public_id", "personas", ["public_id"], unique=True)
    op.create_index("ix_personas_user_id", "personas", ["user_id"])
    op.create_index("ix_personas_workspace_id", "personas", ["workspace_id"])

    bind = op.get_bind()
    before = bind.execute(sa.text("SELECT count(*) FROM conversations")).scalar()
    with op.batch_alter_table("conversations") as batch:
        batch.add_column(sa.Column("persona_id", sa.Integer(), nullable=True))
        batch.create_foreign_key(FK_NAME, "personas", ["persona_id"], ["id"], ondelete="SET NULL")
    after = bind.execute(sa.text("SELECT count(*) FROM conversations")).scalar()
    if after != before:  # pragma: no cover - never seen: stops before anything is recorded
        raise RuntimeError(f"Conversations lost while migrating: {before} → {after}")


def downgrade() -> None:
    with op.batch_alter_table("conversations") as batch:
        batch.drop_constraint(FK_NAME, type_="foreignkey")
        batch.drop_column("persona_id")
    op.drop_table("personas")
