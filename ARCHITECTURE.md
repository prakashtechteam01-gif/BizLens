# BizLens — Product Architecture and Delivery Plan

## Product goal

BizLens helps retailers, wholesalers, distributors, manufacturers and other small businesses turn transaction data into understandable metrics, product comparisons, trends and operational signals. The product must prioritize trustworthy calculations and transparent data quality over AI-generated commentary.

## Current prototype boundary

The current product is a local-first, zero-dependency browser application. It supports manual transaction entry, CSV upload, date/category/region filters, product performance, monthly trends, calculated observations, transaction/product/monthly CSV exports, and browser `localStorage` persistence.

It is not an accounting package, ERP, inventory system, statutory reporting tool, or production SaaS. It has no user authentication, cloud database, server-side backups, role permissions, tenant isolation, or secure server upload pipeline.

## Current code organization

- `index.html`: UI, rendering, browser event handlers and local persistence.
- `bizlens-core.js`: deterministic business calculations, transaction validation, strict CSV parser, product identity and duplicate detection. The module is browser- and Node-compatible.
- `tests/bizlens-core.test.js`: automated unit tests using Node's built-in test runner.

Core calculations are centralized so that CSV imports and manual entry use the same validation rules. The UI should not implement separate revenue/profit formulas.

## Data contract and calculation assumptions

Required transaction fields: `date`, `product_name`, `quantity`, `unit_price`. Optional: `transaction_id`, `product_id`, `category`, `region`, `returned_units`, `unit_cost`.

- Net units = quantity − returned units.
- Net revenue = net units × unit price.
- Net COGS = net units × unit cost.
- Gross profit = net revenue − net COGS.
- Gross margin = gross profit ÷ net revenue × 100.
- Return rate = returned units ÷ quantity × 100.

Returns are assumed to be full-unit returns at the recorded unit price and unit cost. Discounts, taxes, shipping, partial refunds, inventory timing, fees, overhead, credit notes and multiple currencies are not modelled yet. Gross profit must never be labelled net profit. If any record in an aggregate lacks unit cost, profit and margin for that aggregate are unavailable.

Product identity uses normalized `product_id` where available, falling back to normalized product name. A stable SKU/product ID is strongly recommended; names alone can be ambiguous.

## Import and validation pipeline (prototype)

`CSV/XLSX file → format parser → source-header mapping → row-level transaction validation → duplicate review → explicit import confirmation → local persistence → deterministic analytics`.

The CSV parser rejects malformed quotes, duplicate/empty headers and inconsistent row widths. The `.xlsx` parser reads the first worksheet from a standard workbook locally in the browser, including shared strings and inline strings; it has no CDN or remote processing dependency. Legacy `.xls`, `.xlsm`, password-protected files and worksheet selection are outside current scope. Formula cells use their cached workbook values; formulas are not recalculated. The browser upload limit is 5 MB and expanded workbook content is capped at 25 MB.

Validation checks exact `YYYY-MM-DD` calendar dates, non-empty product names, finite numeric values, positive quantity, non-negative returns/prices/costs, and returned quantity not exceeding sold quantity. The CSV parser rejects malformed quotes, duplicate/empty headers, missing required headers and inconsistent row widths.

Duplicate detection checks both transaction ID and a transaction fingerprint. Fingerprint matches are treated as possible duplicates, not proof: two legitimate sales can have identical attributes. The user is shown the count and can confirm skipping them.

If browser storage cannot be parsed, the app must not silently load demo data over it. If individual saved rows fail validation, they are excluded from calculations and the original raw value is backed up in local storage when possible.

## Information architecture

- Overview: KPI cards, revenue timeline, category mix, top products and computed observations.
- Product performance: product-level revenue, net units, gross profit, gross margin and returns.
- Sales trends: monthly revenue, units and gross profit.
- Data manager: CSV/XLSX import, manual entry, searchable transactions, delete and template download.
- Reports & exports: transaction, product, monthly and data dictionary exports.

## Target production SaaS architecture

```text
Browser / Mobile Web
       |
       v
Frontend (React / Next.js, TypeScript)
       |
       v
Backend API (FastAPI, Python)
   |          |             |
   v          v             v
Auth       Import worker   Analytics service
   |          |             |
   +----------+-------------+
              |
              v
       PostgreSQL database
              |
       Private object storage
              |
       Audit events / monitoring / backups
```

### Frontend

- React/Next.js + TypeScript when the product needs a multi-route, authenticated interface.
- Accessible, responsive components for dashboard cards, filters, charts, tables, import preview and forms.
- Charting library such as Apache ECharts or Recharts.

### Backend

- FastAPI with typed request/response schemas.
- Authentication through a mature identity provider or securely implemented OAuth/OIDC.
- Tenant-aware authorization on every query and mutation.
- Import pipeline: upload → file validation → mapping preview → row validation → duplicate review → commit → import summary.
- Background tasks for large imports and scheduled reports.

### Storage and security

- PostgreSQL with tenant ownership on every tenant-owned table.
- Composite foreign keys to prevent cross-tenant product/transaction references.
- Row-level security as defence in depth, plus API-level authorization.
- Private uploaded source files with short-lived signed access URLs.
- Encryption in transit and at rest, secrets management, rate limits, audit logs, retention controls, backups and restore testing.
- Do not collect customer personal data unless there is a clear business requirement and an appropriate privacy basis.

## Phased delivery

### Stage 1 — Analytics foundation (current sprint)
- Centralized deterministic calculations and validation.
- Strict dates and numeric checks.
- Duplicate header/row-shape handling and possible duplicate review.
- Product identity consistency.
- Safer local-storage recovery and user-visible errors.
- Automated tests for metrics, validation, imports and duplicates.

### Stage 2 — Better data management
- Import mapping and preview with row-level accept/reject report.
- Direct `.xlsx` support.
- Product master and SKU reconciliation.
- More flexible source column mapping.
- Import history and downloadable error reports.

### Stage 3 — Private beta SaaS
- Registration, login, password recovery and business workspaces.
- PostgreSQL persistence and tenant isolation.
- Secure file uploads and import history.
- User roles and audit history.
- Backups, monitoring and support process.

### Stage 4 — Vertical templates
- Retail sales template.
- Distributor/wholesaler template.
- Manufacturer sales and production template.
- Inventory snapshot and stock movement model.
- Channel and region analysis.

### Stage 5 — Intelligence features
- Natural-language questions grounded in computed metrics.
- Anomaly detection and explainable alerts.
- Scheduled reports.
- Accounting/POS integrations only after customer demand is validated.

## Key product risks

- Different businesses use inconsistent spreadsheet formats and product naming.
- Revenue is not profit; unit cost alone may not capture full landed cost.
- Returns, discounts, taxes, shipping, credit sales and inventory timing need explicit models.
- Bad source data produces misleading charts; import quality and traceability are core product features.
- Spreadsheet, accounting, POS and BI products are competitors. BizLens must win through easier onboarding, useful workflows and clear insights rather than charts alone.


## Stage 2 implementation update — unified CSV/XLSX import foundation

Implemented in the local-first prototype:
- Generic CSV document parsing and first-worksheet XLSX parsing are separated from canonical transaction validation.
- Suggested header mapping for common aliases, with manual mapping available in the import review UI.
- Ambiguous aliases are not auto-selected; one source column cannot map to multiple canonical fields.
- Row-level validation preserves valid rows and reports rejected rows with source row numbers and reasons.
- Import review includes a source sample, append/replace mode, duplicate screening, and a downloadable rejected-row CSV.
- Numeric Excel date serials are converted when the date field is mapped, including manual mappings.
- The existing analytics engine and localStorage persistence model remain unchanged.

- Product Master (canonical `PRD-...` identities, optional unique SKUs, alias conflict detection, import reconciliation with manual review, and canonical analytics consolidation) is implemented in the local-first `bizlens.workspace.v2` store.

Still pending: worksheet selection, broader Excel format compatibility, import-history persistence, and cloud import jobs.
