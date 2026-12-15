"""Calendar subscriptions can carry an optional display color.

Revision ID: 0085_subscription_color
Revises: 0084_event_reminder_mutes
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0085_subscription_color"
down_revision: Union[str, None] = "0084_event_reminder_mutes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "calendar_subscriptions",
        sa.Column("color", sa.String(length=20), nullable=True),
    )


def downgrade() -> None:
    with op.batch_alter_table("calendar_subscriptions") as batch:
        batch.drop_column("color")
