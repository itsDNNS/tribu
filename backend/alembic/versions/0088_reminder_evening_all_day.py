"""Add optional evening-before reminder preference for all-day events.

Revision ID: 0088_reminder_evening_all_day
Revises: 0087_display_device_member
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0088_reminder_evening_all_day"
down_revision: Union[str, None] = "0087_display_device_member"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "notification_preferences",
        sa.Column("reminder_evening_all_day", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    with op.batch_alter_table("notification_preferences") as batch:
        batch.drop_column("reminder_evening_all_day")
