"""workspaces (step 40)

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-31 18:00:00.000000

Creates `workspaces`, gives a « Personnel » one to every account, and puts each conversation
in its owner's. `conversations` is rebuilt once (conversations.workspace_id is mandatory):
foreign keys are off during migrations (see llamatch.db.run_migrations), so no message is lost.
"""

import secrets
import string
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision: str = "0033"
down_revision: str | None = "0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ALPHABET = string.ascii_letters + string.digits  # as llamatch.models.new_public_id
FK_NAME = "fk_conversations_workspace_id_workspaces"


def upgrade() -> None:
    workspaces = op.create_table(
        "workspaces",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("public_id", sa.String(length=12), nullable=False),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("icon", sa.String(length=40), nullable=False),
        sa.Column("instructions", sa.Text(), nullable=True),
        sa.Column(
            "default_provider_id",
            sa.Integer(),
            sa.ForeignKey("providers.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("default_model", sa.String(length=300), nullable=True),
        sa.Column("default_persona_id", sa.Integer(), nullable=True),
        sa.Column("settings", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_workspaces_public_id", "workspaces", ["public_id"], unique=True)
    op.create_index("ix_workspaces_user_id", "workspaces", ["user_id"])

    bind = op.get_bind()
    now = datetime.now(UTC).replace(tzinfo=None)
    owners = bind.execute(sa.text("SELECT id FROM users ORDER BY id")).scalars().all()
    if owners:
        op.bulk_insert(
            workspaces,
            [
                {
                    "public_id": "".join(secrets.choice(ALPHABET) for _ in range(12)),
                    "user_id": owner,
                    "name": "Personnel",
                    "icon": "user",
                    "settings": {},
                    "created_at": now,
                    "updated_at": now,
                }
                for owner in owners
            ],
        )

    before = bind.execute(sa.text("SELECT count(*) FROM conversations")).scalar()
    op.add_column("conversations", sa.Column("workspace_id", sa.Integer(), nullable=True))
    bind.execute(
        sa.text(
            "UPDATE conversations SET workspace_id ="
            " (SELECT w.id FROM workspaces w WHERE w.user_id = conversations.user_id)"
        )
    )
    with op.batch_alter_table("conversations") as batch:
        batch.alter_column("workspace_id", existing_type=sa.Integer(), nullable=False)
        batch.create_foreign_key(
            FK_NAME, "workspaces", ["workspace_id"], ["id"], ondelete="CASCADE"
        )
        batch.create_index("ix_conversations_workspace_id", ["workspace_id"])
    after = bind.execute(sa.text("SELECT count(*) FROM conversations")).scalar()
    if after != before:  # pragma: no cover - never seen: stops before anything is recorded
        raise RuntimeError(f"Conversations lost while migrating: {before} → {after}")


def downgrade() -> None:
    with op.batch_alter_table("conversations") as batch:
        batch.drop_index("ix_conversations_workspace_id")
        batch.drop_constraint(FK_NAME, type_="foreignkey")
        batch.drop_column("workspace_id")
    op.drop_table("workspaces")
