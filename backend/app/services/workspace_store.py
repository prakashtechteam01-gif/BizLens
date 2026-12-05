"""Tenant-scoped workspace repository/service for Phase C & C.2."""

from __future__ import annotations

import json
import os
from pathlib import Path
from datetime import datetime, timezone
from typing import Any

from app.analytics.core import (
    _text,
    aggregate_products,
    make_id,
    normalize_alias_text,
    total_metrics,
    validate_transaction,
)
from app.core.errors import BizLensError
from app.services.import_engine import (
    build_rejected_csv,
    find_duplicates,
    parse_csv_document,
    parse_xlsx_document,
    preview_import,
    reconcile_import_products,
    suggest_column_mapping,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class WorkspaceStore:
    def __init__(self, state_file: str | None = None) -> None:
        self._state_file = state_file if state_file is not None else os.getenv("BIZLENS_STATE_FILE", ".bizlens_workspace_state.json")
        self._workspaces: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        if not self._state_file or self._state_file == ":memory:" or os.getenv("BIZLENS_DISABLE_DISK_PERSIST") == "1":
            return
        p = Path(self._state_file)
        if not p.exists():
            return
        try:
            self._workspaces = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            pass

    def _save(self) -> None:
        if not self._state_file or self._state_file == ":memory:" or os.getenv("BIZLENS_DISABLE_DISK_PERSIST") == "1":
            return
        Path(self._state_file).write_text(json.dumps(self._workspaces, indent=2), encoding="utf-8")

    def _bucket(self, tenant_id: str) -> dict[str, Any]:
        if tenant_id not in self._workspaces:
            self._workspaces[tenant_id] = {
                "products": [],
                "aliases": [],
                "transactions": [],
                "import_jobs": {},
                "import_history": [],
            }
        return self._workspaces[tenant_id]

    def list_products(self, tenant_id: str, *, status: str = "all", q: str = "") -> dict[str, Any]:
        b = self._bucket(tenant_id)
        items = b["products"]
        if status == "active":
            items = [p for p in items if p["active"]]
        elif status == "inactive":
            items = [p for p in items if not p["active"]]
        needle = q.strip().lower()
        if needle:
            items = [
                p for p in items
                if needle in f"{p['id']} {p['name']} {p.get('sku') or ''} {p['category']}".lower()
            ]
        return {"items": items, "conflicts": self.alias_conflicts(tenant_id)}

    def create_product(self, tenant_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        b = self._bucket(tenant_id)
        name = (payload.get("name") or "").strip()
        if not name:
            raise BizLensError("INVALID_PRODUCT", "Product name is required.", 400)
        sku_raw = (payload.get("sku") or "").strip()
        sku = sku_raw or None
        if sku:
            clash = next((p for p in b["products"] if p.get("sku") and p["sku"].lower() == sku.lower()), None)
            if clash:
                raise BizLensError("DUPLICATE_SKU", f'SKU "{sku}" is already assigned to "{clash["name"]}".', 409)
        now = _now_iso()
        prod = {
            "id": _text(payload.get("id")) or make_id("PRD"),
            "name": name,
            "sku": sku,
            "category": (payload.get("category") or "").strip() or "Uncategorised",
            "unit_of_measure": (payload.get("unit_of_measure") or "").strip() or "unit",
            "active": True if payload.get("active") is None else bool(payload["active"]),
            "created_at": _text(payload.get("created_at")) or now,
            "updated_at": now,
        }
        b["products"].append(prod)
        self._save()
        return prod

    def deactivate_product(self, tenant_id: str, product_id: str) -> dict[str, Any]:
        b = self._bucket(tenant_id)
        prod = next((p for p in b["products"] if p["id"] == product_id), None)
        if not prod:
            raise BizLensError("PRODUCT_NOT_FOUND", f'Product "{product_id}" was not found.', 404)
        prod["active"] = False
        prod["updated_at"] = _now_iso()
        self._save()
        return prod

    def add_alias(self, tenant_id: str, product_id: str, alias_text: str) -> dict[str, Any]:
        b = self._bucket(tenant_id)
        prod = next((p for p in b["products"] if p["id"] == product_id), None)
        if not prod:
            raise BizLensError("PRODUCT_NOT_FOUND", f'Product "{product_id}" was not found.', 404)
        alias = alias_text.strip()
        if not alias:
            raise BizLensError("INVALID_ALIAS", "Alias text is required.", 400)
        norm = normalize_alias_text(alias)
        if any(a["product_id"] == product_id and a["normalized_alias"] == norm for a in b["aliases"]):
            raise BizLensError("DUPLICATE_ALIAS", f'Alias "{alias}" is already linked to "{prod["name"]}".', 409)
        entry = {
            "id": make_id("ALS"),
            "product_id": product_id,
            "alias": alias,
            "normalized_alias": norm,
            "created_at": _now_iso(),
        }
        b["aliases"].append(entry)
        self._save()
        conflicting = list({a["product_id"] for a in b["aliases"] if a["normalized_alias"] == norm and a["product_id"] != product_id})
        return {"alias": entry, "ambiguous": len(conflicting) > 0, "conflicting_product_ids": conflicting}

    def alias_conflicts(self, tenant_id: str) -> list[dict[str, Any]]:
        b = self._bucket(tenant_id)
        by_norm: dict[str, set[str]] = {}
        for a in b["aliases"]:
            by_norm.setdefault(a["normalized_alias"], set()).add(a["product_id"])
        return [{"normalized_alias": k, "product_ids": sorted(v)} for k, v in by_norm.items() if len(v) > 1]

    def add_transaction(self, tenant_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        b = self._bucket(tenant_id)
        try:
            clean = validate_transaction(payload, "API transaction")
        except ValueError as exc:
            raise BizLensError("VALIDATION_ERROR", str(exc), 422) from exc
        if any(t["transaction_id"] == clean["transaction_id"] for t in b["transactions"]):
            raise BizLensError("DUPLICATE_TRANSACTION", f'Transaction "{clean["transaction_id"]}" already exists.', 409)
        b["transactions"].append(clean)
        self._save()
        return clean

    def list_transactions(self, tenant_id: str) -> list[dict[str, Any]]:
        return list(self._bucket(tenant_id)["transactions"])

    def preview_import_upload(
        self,
        tenant_id: str,
        *,
        filename: str,
        raw_bytes: bytes,
        mapping_override: dict[str, str] | None = None,
        mode: str = "append",
    ) -> dict[str, Any]:
        if len(raw_bytes) > 5 * 1024 * 1024:
            raise BizLensError("FILE_TOO_LARGE", "File is larger than 5 MB.", 413)
        lower = filename.lower()
        if lower.endswith(".csv"):
            doc = parse_csv_document(raw_bytes)
        elif lower.endswith(".xlsx"):
            doc = parse_xlsx_document(raw_bytes)
        else:
            raise BizLensError("UNSUPPORTED_FILE", "Choose a .csv or .xlsx file.", 400)

        b = self._bucket(tenant_id)
        suggested = suggest_column_mapping(doc["headers"])
        mapping = mapping_override if mapping_override else suggested["mapping"]
        preview = preview_import(doc, mapping, b["transactions"], mode=mode)
        reconciliation = reconcile_import_products(preview["accepted"], b["products"], b["aliases"])

        job_id = make_id("IMP")
        job = {
            "job_id": job_id,
            "filename": filename,
            "source_type": doc["sourceType"],
            "worksheet_name": doc["worksheet"],
            "mode": mode,
            "status": "preview_ready",
            "headers": doc["headers"],
            "mapping": preview["mapping"],
            "accepted": preview["accepted"],
            "rejected": preview["rejected"],
            "duplicates": preview["duplicates"],
            "reconciliation_groups": reconciliation["groups"],
            "counts": {
                "total_rows": preview["totalRows"],
                "accepted_rows": len(preview["accepted"]),
                "rejected_rows": len(preview["rejected"]),
                "duplicate_rows": len(preview["duplicates"]),
            },
            "created_at": _now_iso(),
        }
        b["import_jobs"][job_id] = job
        return {
            "job_id": job_id,
            "source_type": job["source_type"],
            "worksheet_name": job["worksheet_name"],
            "headers": job["headers"],
            "suggested_mapping": job["mapping"],
            "counts": job["counts"],
            "rejected_sample": job["rejected"][:50],
            "reconciliation_groups": job["reconciliation_groups"],
        }

    def commit_import_job(self, tenant_id: str, job_id: str, *, mode: str, decisions: dict[str, dict[str, Any]]) -> dict[str, Any]:
        b = self._bucket(tenant_id)
        job = b["import_jobs"].get(job_id)
        if not job:
            raise BizLensError("IMPORT_NOT_FOUND", f'Import job "{job_id}" was not found.', 404)
        if job["status"] == "committed":
            raise BizLensError("ALREADY_COMMITTED", "This import job has already been committed.", 409)

        accepted = [dict(t) for t in job["accepted"]]
        groups = job["reconciliation_groups"]
        linked = 0
        created = 0
        unresolved = 0
        index_to_master: dict[int, str] = {}

        for g in groups:
            dec = decisions.get(g["key"])
            if not dec:
                dec = {"type": "link", "product_id": g["suggestedProductId"]} if (g["status"] == "matched" and g["suggestedProductId"]) else {"type": "unresolved"}

            master_id = None
            if dec.get("type") == "link" and dec.get("product_id"):
                target = next((p for p in b["products"] if p["id"] == dec["product_id"]), None)
                if not target:
                    raise BizLensError("PRODUCT_NOT_FOUND", f'Product "{dec["product_id"]}" was not found.', 404)
                master_id = target["id"]
                linked += len(g["indices"])
                if dec.get("add_alias") and normalize_alias_text(g["product_name"]) != normalize_alias_text(target["name"]):
                    norm = normalize_alias_text(g["product_name"])
                    if not any(a["product_id"] == target["id"] and a["normalized_alias"] == norm for a in b["aliases"]):
                        self.add_alias(tenant_id, target["id"], g["product_name"])
            elif dec.get("type") == "create":
                prod = self.create_product(tenant_id, {
                    "name": g["product_name"],
                    "sku": g["sku"],
                    "category": g.get("category") or "Uncategorised",
                })
                master_id = prod["id"]
                created += 1
                linked += len(g["indices"])
            else:
                unresolved += len(g["indices"])

            if master_id:
                for idx in g["indices"]:
                    index_to_master[idx] = master_id

        final_txs = []
        for idx, tx in enumerate(accepted):
            mid = index_to_master.get(idx)
            if mid:
                tx["master_product_id"] = mid
            final_txs.append(tx)

        b["transactions"] = final_txs if mode == "replace" else [*b["transactions"], *final_txs]
        job["status"] = "committed"
        job["mode"] = mode
        job["completed_at"] = _now_iso()
        job["reconciliation_summary"] = {"linked": linked, "created": created, "unresolved": unresolved}
        b["import_history"].insert(0, {
            "id": job["job_id"],
            "filename": job["filename"],
            "source_type": job["source_type"],
            "worksheet_name": job["worksheet_name"],
            "mode": mode,
            "counts": job["counts"],
            "reconciliation_summary": job["reconciliation_summary"],
            "created_at": job["created_at"],
            "completed_at": job["completed_at"],
        })
        self._save()
        return {
            "job_id": job_id,
            "status": "committed",
            "counts": job["counts"],
            "reconciliation_summary": job["reconciliation_summary"],
        }

    def list_imports(self, tenant_id: str) -> list[dict[str, Any]]:
        return list(self._bucket(tenant_id)["import_history"])

    def get_rejected_csv(self, tenant_id: str, job_id: str) -> str:
        job = self._bucket(tenant_id)["import_jobs"].get(job_id)
        if not job:
            raise BizLensError("IMPORT_NOT_FOUND", f'Import job "{job_id}" was not found.', 404)
        return build_rejected_csv(job["rejected"], job["headers"])

    def migrate_local_v2(self, tenant_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        b = self._bucket(tenant_id)
        migrated_products = 0
        migrated_aliases = 0
        migrated_txs = 0

        existing_ids = {p["id"] for p in b["products"]}
        for p in payload.get("products", []):
            if p.get("id") and p["id"] not in existing_ids:
                self.create_product(tenant_id, p)
                existing_ids.add(p["id"])
                migrated_products += 1

        for a in payload.get("aliases", []):
            if a.get("product_id") and a.get("alias"):
                norm = normalize_alias_text(a["alias"])
                if not any(x["product_id"] == a["product_id"] and x["normalized_alias"] == norm for x in b["aliases"]):
                    self.add_alias(tenant_id, a["product_id"], a["alias"])
                    migrated_aliases += 1

        valid_txs = []
        for i, t in enumerate(payload.get("transactions", [])):
            try:
                valid_txs.append(validate_transaction(t, f"Migration row {i + 1}"))
            except ValueError as exc:
                raise BizLensError("MIGRATION_VALIDATION_ERROR", str(exc), 422) from exc

        dups = find_duplicates(b["transactions"], valid_txs)
        dup_set = {d["incomingIndex"] for d in dups}
        to_add = [t for idx, t in enumerate(valid_txs) if idx not in dup_set]
        b["transactions"].extend(to_add)
        self._save()
        migrated_txs = len(to_add)

        return {
            "migrated_products": migrated_products,
            "migrated_aliases": migrated_aliases,
            "migrated_transactions": migrated_txs,
            "skipped_duplicates": len(dups),
            "totals": total_metrics(b["transactions"], b["products"]),
        }

    def analytics_overview(self, tenant_id: str) -> dict[str, Any]:
        b = self._bucket(tenant_id)
        totals = total_metrics(b["transactions"], b["products"])
        products = sorted(aggregate_products(b["transactions"], b["products"]), key=lambda x: x["revenue"], reverse=True)
        return {"totals": totals, "top_products": products[:8]}

    def analytics_products(self, tenant_id: str) -> list[dict[str, Any]]:
        b = self._bucket(tenant_id)
        return sorted(aggregate_products(b["transactions"], b["products"]), key=lambda x: x["revenue"], reverse=True)
