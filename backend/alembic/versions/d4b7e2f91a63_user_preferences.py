"""User preferences: JSON-настройки интерфейса в аккаунте

Revision ID: d4b7e2f91a63
Revises: c3a9d1e47b52
Create Date: 2026-11-05 12:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'd4b7e2f91a63'
down_revision = 'c3a9d1e47b52'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('users', sa.Column('preferences', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'preferences')
