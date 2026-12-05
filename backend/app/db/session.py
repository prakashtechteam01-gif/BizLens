"""PostgreSQL SQLAlchemy session and RLS tenant-context helpers."""

from __future__ import annotations

import os
from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql+psycopg://bizlens:bizlens@localhost:5432/bizlens")


def create_db_engine(url: str = DATABASE_URL):
    return create_engine(url, pool_pre_ping=True, future=True)


def set_tenant_context(session: Session, *, tenant_id: str, user_id: str) -> None:
    """Set transaction-local PostgreSQL RLS context variables."""
    session.execute(text("SET LOCAL app.tenant_id = :tid"), {"tid": tenant_id})
    session.execute(text("SET LOCAL app.user_id = :uid"), {"uid": user_id})


@contextmanager
def tenant_session(session_factory: sessionmaker, *, tenant_id: str, user_id: str) -> Iterator[Session]:
    with session_factory() as session:
        with session.begin():
            set_tenant_context(session, tenant_id=tenant_id, user_id=user_id)
            yield session
