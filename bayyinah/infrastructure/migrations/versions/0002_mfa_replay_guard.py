"""TOTP replay guard: remember the last accepted time-step per user.

Revision ID: 0002_mfa_replay_guard
Revises: 0001_initial
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0002_mfa_replay_guard"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("mfa_last_step", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "mfa_last_step")
