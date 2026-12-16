"""Add optional member_user_id to display_devices for personal displays.

Revision ID: 0087_display_device_member
Revises: 0086_reminder_evening_before
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0087_display_device_member"
down_revision: Union[str, None] = "0086_reminder_evening_before"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("display_devices") as batch:
        batch.add_column(sa.Column("member_user_id", sa.Integer(), nullable=True))
        batch.create_foreign_key(
            "fk_display_devices_member_user_id",
            "users",
            ["member_user_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch.create_index("ix_display_devices_member_user_id", ["member_user_id"])


def downgrade() -> None:
    # Revoke active personal displays before dropping the column so they cannot
    # widen into family-wide tokens on rollback.
    op.execute(
        "UPDATE display_devices SET revoked_at = CURRENT_TIMESTAMP "
        "WHERE member_user_id IS NOT NULL AND revoked_at IS NULL"
    )
    with op.batch_alter_table("display_devices") as batch:
        batch.drop_index("ix_display_devices_member_user_id")
        batch.drop_constraint("fk_display_devices_member_user_id", type_="foreignkey")
        batch.drop_column("member_user_id")
