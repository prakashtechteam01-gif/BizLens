"""Initial BizLens multi-tenant schema aligned with DATA_MODEL.sql.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-02
"""

from __future__ import annotations

from pathlib import Path
from alembic import op

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    sql_path = Path(__file__).resolve().parents[3] / "DATA_MODEL.sql"
    op.execute(sql_path.read_text(encoding="utf-8"))


def downgrade() -> None:
    for table in [
        "audit_events",
        "sales_transactions",
        "import_jobs",
        "product_aliases",
        "products",
        "tenant_memberships",
        "users",
        "tenants",
    ]:
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE;")
