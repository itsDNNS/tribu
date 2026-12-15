"""Add optional evening-before event reminder preference.

Revision ID: 0086_reminder_evening_before
Revises: 0085_subscription_color
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0086_reminder_evening_before"
down_revision: Union[str, None] = "0085_subscription_color"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "notification_preferences",
        sa.Column("reminder_evening_before", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    with op.batch_alter_table("notification_preferences") as batch:
        batch.drop_column("reminder_evening_before")
