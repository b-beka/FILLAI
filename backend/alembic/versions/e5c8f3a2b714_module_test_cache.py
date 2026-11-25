"""Module test cache: готовый тест модуля хранится в course_modules.test_json

Revision ID: e5c8f3a2b714
Revises: d4b7e2f91a63
Create Date: 2026-11-26 12:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'e5c8f3a2b714'
down_revision = 'd4b7e2f91a63'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('course_modules', sa.Column('test_json', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('course_modules', 'test_json')
