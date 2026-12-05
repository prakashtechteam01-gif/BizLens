# BizLens — Phase B: Full-Stack Architecture & FastAPI API Contracts

This specification bridges the completed Stage 2 local-first prototype (`bizlens-core.js` + `bizlens.workspace.v2`) to the target **Modular Monolith** SaaS backend (**Python + FastAPI + PostgreSQL + SQLAlchemy + Alembic**) and **React + TypeScript** frontend.

## 1. System Boundaries & Multi-Tenant Isolation

- **Architecture:** Single modular FastAPI application (`workspaces`, `products`, `imports`, `transactions`, `analytics`, `reports`) backed by PostgreSQL and private object storage.
- **Authentication:** Managed OAuth/OIDC or JWT verification in FastAPI middleware. Never trust client-supplied `user_id` or `tenant_id` without verifying `tenant_memberships`.
- **Database Session Context:** Every authenticated workspace request opens a DB transaction and sets `SET LOCAL app.user_id = '<uuid>'` and `SET LOCAL app.tenant_id = '<uuid>'` after verifying membership and role.
- **Role Matrix:**
  - `owner` / `admin`: Workspace settings, member management, replace-mode imports, delete transactions, product deactivation.
  - `analyst`: Create/edit products & aliases, upload & commit append-mode imports, view analytics/exports.
  - `viewer`: Read-only access to dashboards, analytics, and exports.

## 2. Standard Error Envelope

All `4xx`/`5xx` responses return a deterministic JSON payload:

```json
{
  "error": {
    "code": "DUPLICATE_SKU",
    "message": "SKU \"NB201\" is already assigned to \"Classmate Notebook\".",
    "details": {}
  }
}
```

## 3. REST API Contracts (`/api/v1`)

### A. Workspaces & Local-to-Cloud Migration
| Method | Path | Purpose | Role |
| --- | --- | --- | --- |
| `GET` | `/api/v1/workspaces` | List workspaces for current user | Any |
| `POST` | `/api/v1/workspaces` | Create new business workspace (bootstrap owner) | Any |
| `POST` | `/api/v1/workspaces/{id}/import-local-v2` | Migrate `bizlens.workspace.v2` JSON into PostgreSQL with validation, deduplication, and analytics parity check | `owner`, `admin` |

### B. Product Master & Aliases
| Method | Path | Request / Query | Response | Role |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/products` | `?status=active\|inactive\|all&q=...` | `{ items: Product[], conflicts: AliasConflict[] }` | `viewer`+ |
| `POST` | `/api/v1/products` | `{ name, sku?, category?, unit_of_measure? }` | `201 Product` (enforces optional unique CI SKU) | `analyst`+ |
| `PATCH` | `/api/v1/products/{id}` | `{ name?, sku?, category?, unit_of_measure?, active? }` | `200 Product` | `analyst`+ |
| `POST` | `/api/v1/products/{id}/deactivate` | `—` | `200 Product` (`active: false`, preserves history) | `analyst`+ |
| `POST` | `/api/v1/products/{id}/aliases` | `{ alias }` | `201 { alias, ambiguous, conflicting_product_ids }` | `analyst`+ |
| `DELETE` | `/api/v1/products/{id}/aliases/{alias_id}` | `—` | `204 No Content` | `analyst`+ |
| `GET` | `/api/v1/products/aliases/conflicts` | `—` | `{ conflicts: [{ normalized_alias, product_ids }] }` | `viewer`+ |

### C. Unified CSV/XLSX Import & Reconciliation Pipeline
1. **`POST /api/v1/imports/preview`** (`multipart/form-data`: `file`, optional `mapping` JSON, `mode=append|replace`)
   - Stores raw file in private object storage (`storage_key`), parses CSV or first-worksheet `.xlsx` (25 MB expanded safety cap), suggests column mappings, validates rows, screens duplicates, and runs `matchProductCandidates` against `products` + `product_aliases`.
   - Returns:
     ```json
     {
       "job_id": "uuid",
       "source_type": "xlsx",
       "worksheet_name": "Sheet1",
       "headers": ["Date", "Product", "SKU", "Qty", "Price"],
       "suggested_mapping": { "date": "Date", "product_name": "Product" },
       "counts": { "total_rows": 33, "accepted_rows": 33, "rejected_rows": 0, "duplicate_rows": 0 },
       "rejected_sample": [],
       "reconciliation_groups": [
         { "key": "sku:nb201", "product_name": "Classmate Notebook", "sku": "NB201", "count": 5, "status": "matched", "suggested_product_id": "uuid", "candidates": [] }
       ]
     }
     ```
2. **`POST /api/v1/imports/{job_id}/commit`**
   - Body: `{ mode: "append" | "replace", mapping: {...}, decisions: { [group_key]: { type: "link" | "create" | "unresolved", product_id?, add_alias? } } }`
   - Executes inside one PostgreSQL transaction: applies Product Master creations/links (preserving `product_name_snapshot`, `sku_snapshot`, `category_snapshot`), inserts accepted `sales_transactions`, marks `import_jobs.status = 'committed'`, and writes an `audit_events` record.
   - `replace` mode requires `owner` or `admin` role.
3. **`GET /api/v1/imports`** — Lists `import_jobs` newest-first for the Import History audit table.
4. **`GET /api/v1/imports/{job_id}/rejected.csv`** — Streams downloadable rejected-row CSV report.

### D. Transactions & Analytics
| Method | Path | Query / Body | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/transactions` | `?from=&to=&category=&region=&q=&limit=&offset=` | Returns paginated transactions |
| `POST` | `/api/v1/transactions` | `{ date, product_name, product_id?, master_product_id?, category?, region?, quantity, returned_units?, unit_price, unit_cost? }` | Manual entry with duplicate check |
| `DELETE` | `/api/v1/transactions/{id}` | `—` | Single-record delete + audit event (`admin`/`owner`) |
| `GET` | `/api/v1/analytics/overview` | `?from=&to=&category=&region=` | KPIs, monthly series, top products, category mix |
| `GET` | `/api/v1/analytics/products` | `?from=&to=&category=&sort=` | Canonical Product Master grouping + unresolved flag |
| `GET` | `/api/v1/analytics/trends` | `?from=&to=` | Monthly units, revenue, gross profit, margin |
| `GET` | `/api/v1/exports/{transactions\|products\|trends}.csv` | Same filters | UTF-8 BOM CSV export |

## 4. JS ↔ Python Calculation Parity Contract

To guarantee zero divergence between `bizlens-core.js` and the FastAPI analytics service:
- **Authoritative Formulas:**
  - `net_units = quantity - returned_units`
  - `net_revenue = round4(net_units * unit_price)`
  - `net_cogs = round4(net_units * unit_cost)` (only when `unit_cost IS NOT NULL`)
  - `gross_profit = round4(net_revenue - net_cogs)` (returns `null` for an aggregate if **any** record in that aggregate has `unit_cost IS NULL`)
  - `gross_margin = (gross_profit / net_revenue) * 100` when `net_revenue > 0` and `gross_profit IS NOT NULL`, else `null`
  - `return_rate = (returned_units / quantity) * 100`
- **Rounding:** Python uses `Decimal.quantize(Decimal('0.0001'), rounding=ROUND_HALF_UP)` matching `roundCurrency` in `bizlens-core.js`.
- **Parity Verification:** `sample-data.csv` (expected `revenue = 736842`, `profit = 273942`, `products = 7`) and `tests/bizlens-core.test.js` edge-case fixtures must be mirrored in `backend/tests/test_analytics_parity.py` during Phase C.
