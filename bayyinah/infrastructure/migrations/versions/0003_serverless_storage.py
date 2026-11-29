"""Serverless support: encrypted object table and rate-limit counters (no Redis / no disk).

Revision ID: 0003_serverless_storage
Revises: 0002_mfa_replay_guard
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0003_serverless_storage"
down_revision = "0002_mfa_replay_guard"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "storage_objects",
        sa.Column("key", sa.String(255), primary_key=True),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_table(
        "rate_limit_counters",
        sa.Column("key", sa.String(255), primary_key=True),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("rate_limit_counters")
    op.drop_table("storage_objects")
