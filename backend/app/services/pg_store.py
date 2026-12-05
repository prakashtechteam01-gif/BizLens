"""SQLAlchemy PostgreSQL repository implementing the WorkspaceStore contract with RLS."""

from __future__ import annotations

from datetime import date as dt_date, datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.analytics.core import aggregate_products, normalize_alias_text, total_metrics, validate_transaction
from app.core.errors import BizLensError
from app.db.session import tenant_session
from app.models.orm import ImportJob, Product, ProductAlias, SalesTransaction


def _product_to_dict(p: Product) -> dict[str, Any]:
    return {
        "id": str(p.id),
        "name": p.name,
        "sku": p.sku,
        "category": p.category or "Uncategorised",
        "unit_of_measure": p.unit_of_measure,
        "active": p.active,
        "created_at": p.created_at.isoformat(),
        "updated_at": p.updated_at.isoformat(),
    }


def _tx_to_dict(t: SalesTransaction) -> dict[str, Any]:
    out: dict[str, Any] = {
        "transaction_id": t.external_transaction_id or str(t.id),
        "date": t.transaction_date.isoformat(),
        "product_id": t.sku_snapshot or "",
        "product_name": t.product_name_snapshot,
        "category": t.category_snapshot or "Uncategorised",
        "region": t.region or "Unspecified",
        "quantity": float(t.quantity),
        "returned_units": float(t.returned_units),
        "unit_price": float(t.unit_price),
        "unit_cost": None if t.unit_cost is None else float(t.unit_cost),
    }
    if t.product_id:
        out["master_product_id"] = str(t.product_id)
    return out


class SqlAlchemyWorkspaceStore:
    def __init__(self, session_factory: sessionmaker) -> None:
        self._session_factory = session_factory

    def list_products(self, tenant_id: str, *, user_id: str, status: str = "all", q: str = "") -> dict[str, Any]:
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            stmt = select(Product).where(Product.tenant_id == UUID(tenant_id))
            if status == "active":
                stmt = stmt.where(Product.active.is_(True))
            elif status == "inactive":
                stmt = stmt.where(Product.active.is_(False))
            items = [_product_to_dict(p) for p in db.scalars(stmt).all()]
            if q.strip():
                needle = q.strip().lower()
                items = [p for p in items if needle in f"{p['id']} {p['name']} {p.get('sku') or ''} {p['category']}".lower()]

            aliases = db.scalars(select(ProductAlias).where(ProductAlias.tenant_id == UUID(tenant_id))).all()
            by_norm: dict[str, set[str]] = {}
            for a in aliases:
                by_norm.setdefault(a.normalized_alias, set()).add(str(a.product_id))
            conflicts = [{"normalized_alias": k, "product_ids": sorted(v)} for k, v in by_norm.items() if len(v) > 1]
            return {"items": items, "conflicts": conflicts}

    def create_product(self, tenant_id: str, payload: dict[str, Any], *, user_id: str) -> dict[str, Any]:
        name = (payload.get("name") or "").strip()
        if not name:
            raise BizLensError("INVALID_PRODUCT", "Product name is required.", 400)
        sku = (payload.get("sku") or "").strip() or None
        now = datetime.now(timezone.utc)
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            if sku:
                existing = db.scalars(select(Product).where(Product.tenant_id == UUID(tenant_id))).all()
                clash = next((p for p in existing if p.sku and p.sku.strip().lower() == sku.lower()), None)
                if clash:
                    raise BizLensError("DUPLICATE_SKU", f'SKU "{sku}" is already assigned to "{clash.name}".', 409)
            prod = Product(
                id=uuid4(),
                tenant_id=UUID(tenant_id),
                sku=sku,
                name=name,
                category=(payload.get("category") or "").strip() or "Uncategorised",
                unit_of_measure=(payload.get("unit_of_measure") or "").strip() or "unit",
                active=True,
                created_at=now,
                updated_at=now,
            )
            db.add(prod)
            db.flush()
            return _product_to_dict(prod)

    def deactivate_product(self, tenant_id: str, product_id: str, *, user_id: str) -> dict[str, Any]:
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            prod = db.scalar(select(Product).where(Product.tenant_id == UUID(tenant_id), Product.id == UUID(product_id)))
            if not prod:
                raise BizLensError("PRODUCT_NOT_FOUND", f'Product "{product_id}" was not found.', 404)
            prod.active = False
            prod.updated_at = datetime.now(timezone.utc)
            db.flush()
            return _product_to_dict(prod)

    def add_alias(self, tenant_id: str, product_id: str, alias_text: str, *, user_id: str) -> dict[str, Any]:
        alias = alias_text.strip()
        if not alias:
            raise BizLensError("INVALID_ALIAS", "Alias text is required.", 400)
        norm = normalize_alias_text(alias)
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            prod = db.scalar(select(Product).where(Product.tenant_id == UUID(tenant_id), Product.id == UUID(product_id)))
            if not prod:
                raise BizLensError("PRODUCT_NOT_FOUND", f'Product "{product_id}" was not found.', 404)
            existing = db.scalars(select(ProductAlias).where(ProductAlias.tenant_id == UUID(tenant_id), ProductAlias.normalized_alias == norm)).all()
            if any(str(a.product_id) == product_id for a in existing):
                raise BizLensError("DUPLICATE_ALIAS", f'Alias "{alias}" is already linked to "{prod.name}".', 409)
            entry = ProductAlias(
                id=uuid4(),
                tenant_id=UUID(tenant_id),
                product_id=UUID(product_id),
                alias=alias,
                normalized_alias=norm,
                created_at=datetime.now(timezone.utc),
            )
            db.add(entry)
            db.flush()
            conflicting = sorted({str(a.product_id) for a in existing if str(a.product_id) != product_id})
            return {
                "alias": {"id": str(entry.id), "product_id": product_id, "alias": alias, "normalized_alias": norm},
                "ambiguous": len(conflicting) > 0,
                "conflicting_product_ids": conflicting,
            }

    def list_transactions(self, tenant_id: str, *, user_id: str) -> list[dict[str, Any]]:
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            rows = db.scalars(select(SalesTransaction).where(SalesTransaction.tenant_id == UUID(tenant_id))).all()
            return [_tx_to_dict(t) for t in rows]

    def add_transaction(self, tenant_id: str, payload: dict[str, Any], *, user_id: str) -> dict[str, Any]:
        try:
            clean = validate_transaction(payload, "API transaction")
        except ValueError as exc:
            raise BizLensError("VALIDATION_ERROR", str(exc), 422) from exc
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            tx = SalesTransaction(
                id=uuid4(),
                tenant_id=UUID(tenant_id),
                external_transaction_id=clean["transaction_id"],
                transaction_date=dt_date.fromisoformat(clean["date"]),
                product_id=UUID(clean["master_product_id"]) if clean.get("master_product_id") else None,
                product_name_snapshot=clean["product_name"],
                sku_snapshot=clean["product_id"] or None,
                category_snapshot=clean["category"],
                region=clean["region"],
                quantity=Decimal(str(clean["quantity"])),
                returned_units=Decimal(str(clean["returned_units"])),
                unit_price=Decimal(str(clean["unit_price"])),
                unit_cost=None if clean["unit_cost"] is None else Decimal(str(clean["unit_cost"])),
                created_at=datetime.now(timezone.utc),
            )
            db.add(tx)
            db.flush()
            return _tx_to_dict(tx)

    def list_imports(self, tenant_id: str, *, user_id: str) -> list[dict[str, Any]]:
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            jobs = db.scalars(
                select(ImportJob).where(ImportJob.tenant_id == UUID(tenant_id)).order_by(ImportJob.created_at.desc())
            ).all()
            return [
                {
                    "id": str(j.id),
                    "filename": j.original_filename,
                    "source_type": j.source_type,
                    "worksheet_name": j.worksheet_name,
                    "mode": j.import_mode,
                    "counts": {
                        "total_rows": j.total_rows,
                        "accepted_rows": j.accepted_rows,
                        "rejected_rows": j.rejected_rows,
                        "duplicate_rows": j.duplicate_rows,
                    },
                    "reconciliation_summary": j.reconciliation_summary,
                    "created_at": j.created_at.isoformat(),
                    "completed_at": j.completed_at.isoformat() if j.completed_at else None,
                }
                for j in jobs
            ]

    def analytics_overview(self, tenant_id: str, *, user_id: str) -> dict[str, Any]:
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            prods = [_product_to_dict(p) for p in db.scalars(select(Product).where(Product.tenant_id == UUID(tenant_id))).all()]
            txs = [_tx_to_dict(t) for t in db.scalars(select(SalesTransaction).where(SalesTransaction.tenant_id == UUID(tenant_id))).all()]
            totals = total_metrics(txs, prods)
            top = sorted(aggregate_products(txs, prods), key=lambda x: x["revenue"], reverse=True)[:8]
            return {"totals": totals, "top_products": top}

    def analytics_products(self, tenant_id: str, *, user_id: str) -> list[dict[str, Any]]:
        with tenant_session(self._session_factory, tenant_id=tenant_id, user_id=user_id) as db:
            prods = [_product_to_dict(p) for p in db.scalars(select(Product).where(Product.tenant_id == UUID(tenant_id))).all()]
            txs = [_tx_to_dict(t) for t in db.scalars(select(SalesTransaction).where(SalesTransaction.tenant_id == UUID(tenant_id))).all()]
            return sorted(aggregate_products(txs, prods), key=lambda x: x["revenue"], reverse=True)
