"""Add optional all-day context presentation preference.

Revision ID: 0089_event_day_context
Revises: 0088_reminder_evening_all_day
"""
from alembic import op
import sqlalchemy as sa

revision = "0089_event_day_context"
down_revision = "0088_reminder_evening_all_day"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "calendar_events",
        sa.Column("display_as_context", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    with op.batch_alter_table("calendar_events") as batch:
        batch.drop_column("display_as_context")
