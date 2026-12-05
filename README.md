# BizLens — Business Analytics Platform

BizLens is a zero-dependency, local-first browser prototype for analysing transaction-level business data. It is an early product foundation, not a production SaaS or accounting system.

## Run the prototype

1. Extract the complete ZIP folder.
2. Open `index.html` in a modern browser. The app includes an embedded copy of its core, so Add Record and CSV/XLSX import do not depend on a separate JavaScript file loading. Keep `bizlens-core.js` in the folder as the shared source used by automated tests and development.
3. On a fresh browser profile, clearly labelled illustrative demo data is shown.
4. Use **Data manager** to add transactions manually or import a CSV file.

No build tools, package installation, API key, or server are required to run the browser prototype. The browser app is self-contained and works offline once extracted.

## Run automated tests

Node.js 18 or newer is recommended. From the project folder:

```bash
node --test tests/bizlens-core.test.js
```

The tests cover baseline revenue/profit, gross margin, missing costs, strict dates, numeric validation, CSV parsing, XLSX parsing, Excel date serials, duplicate detection, product identity, and corrupt stored data handling.

## Supported data input

The prototype accepts CSV files (UTF-8 recommended) and standard `.xlsx` workbooks. Excel import is processed locally in the browser without a CDN or remote service. The first worksheet is imported; legacy `.xls`, macro-enabled `.xlsm`, password-protected workbooks and multi-sheet selection are not supported. Formula cells use cached workbook values; BizLens does not recalculate Excel formulas. CSV and Excel imports open a shared review step with suggested source-column mappings, a five-row source preview, append/replace selection, row-level validation, duplicate screening, and a downloadable rejected-row report.

Required columns:

- `date` — exact calendar date in `YYYY-MM-DD` format
- `product_name` — product name
- `quantity` — units sold before returns; must be greater than zero
- `unit_price` — selling price per unit, in INR; zero is allowed for samples/free items

Optional columns:

- `transaction_id` — source transaction identifier
- `product_id` — SKU/product identifier; recommended for reliable product grouping
- `category`
- `region`
- `returned_units` — defaults to zero
- `unit_cost` — leave blank when unavailable

A downloadable template is available inside the app. CSV parsing rejects duplicate/empty headers, malformed quoting, and row-width mismatches. Excel parsing reads common `.xlsx` worksheet cells, shared strings and inline strings, and converts numeric Excel date serials when the date field is mapped. Expanded workbook content is limited to 25 MB as a basic resource-safety guard. Required source columns can use recognised aliases (for example `qty`, `product`, `sale_date`, and `price`) or be mapped manually. Missing required mappings prevent import. Invalid transaction rows are reported individually with their source row number; valid rows can still be imported. Import review identifies repeated transaction IDs and matching transaction fingerprints; possible duplicates are excluded from the accepted set and shown in the final confirmation summary.

## Metrics and assumptions

- **Net units** = quantity − returned units.
- **Net revenue** = net units × unit price.
- **Net cost of goods** = net units × unit cost.
- **Gross profit** = net revenue − net cost of goods.
- **Gross margin** = gross profit ÷ net revenue × 100.
- **Return rate** = returned units ÷ quantity × 100.

The app assumes returns are full-unit returns at the recorded unit price and unit cost. It does not currently model discounts, taxes, shipping, partial refunds, inventory timing, payment fees, overheads, credit notes, or different currencies. Gross profit is not net profit. If any transaction in an aggregate has missing unit cost, aggregate gross profit and margin are marked unavailable rather than estimated.

Product analytics group by normalized `product_id` when supplied, otherwise by normalized product name. Businesses should use stable product IDs/SKUs to avoid accidental grouping differences.

## Storage and recovery

This prototype processes data in the browser and saves records in browser `localStorage`. Files are not uploaded to a BizLens server. Data is tied to that browser profile/device and may be lost if browser storage is cleared. Export a backup regularly.

If stored JSON cannot be parsed, BizLens will not silently replace it with demo data; it opens with no calculated records and displays a recovery warning. If some saved rows are invalid, those rows are excluded from calculations and a raw browser-storage backup is retained where storage permits. Do not upload personal customer data, phone numbers, addresses, bank details, or other sensitive information.

This is a prototype, not a production multi-user system. It has no authentication, encrypted cloud storage, role permissions, server-side backups, or tenant isolation.

## Project files

- `index.html` — browser application and UI
- `bizlens-core.js` — shared deterministic calculations, validation, CSV/XLSX parsing, column mapping, import preview and duplicate detection
- `tests/bizlens-core.test.js` — automated Node.js test suite
- `ARCHITECTURE.md` — current architecture and phased production direction
- `DATA_MODEL.sql` — proposed PostgreSQL schema for a multi-tenant SaaS version; review and test before production use
- `sample-data.csv` — illustrative sample transaction data
- `sample-data.xlsx` — the same 33 illustrative transactions in a standard Excel workbook, for testing direct `.xlsx` import

## Recommended next milestones

1. Product master and inventory snapshots, including SKU reconciliation.
2. Import history and repeatable import audit records.
3. Broader Excel support: worksheet selection, explicit date-format handling and large-workbook performance.
4. Explicit discounts, taxes, shipping, refunds and multi-currency event models.
5. User accounts, workspaces, authentication, row-level tenant isolation and private file storage.
6. PostgreSQL + API backend, audit log, secure file processing, backups and restore tests.
7. Saved reports and carefully grounded AI-assisted explanations after customer validation.

Do not treat the demo sample data as real market or business results.

### Overview actions
The Overview page provides separate **Upload CSV** and **Upload Excel** actions, **Export CSV**, and **Manage / delete records**. Individual transactions are deleted from the Data Manager table using the Delete action on that row. **Clear data** is a separate whole-dataset operation and requires confirmation.

### Product Master
The **Product master** tab manages canonical product identities (`PRD-...`), optional unique SKUs, product aliases (with cross-product ambiguity warnings), and safe deactivation. During CSV/XLSX import review, incoming products can be linked to existing products, created in Product Master, or left unresolved without altering original transaction snapshots.
