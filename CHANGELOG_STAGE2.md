# BizLens — Stage 2 changelog

## Import foundation (CSV)

- Added generic CSV document parsing while preserving the original strict `parseCSV()` API for existing callers/tests.
- Added source-header normalisation and suggested mappings for common aliases (date, product, SKU, quantity, price, cost, returns, region, category, transaction ID).
- Added explicit mapping validation: required fields must be mapped and a source column cannot be assigned to multiple canonical fields.
- Added row-level import preview results with accepted transactions, rejected source rows, and validation messages.
- Added import review UI with source preview, manual mapping selectors, append/replace mode, duplicate counts, and explicit commit confirmation.
- Added downloadable rejected-row CSV report.
- Preserved the existing analytics calculations and browser localStorage persistence.
- Added six Stage 2 core tests; full suite currently passes 19/19.

## Still pending

- Persistent import history, product master/SKU reconciliation, and cloud import jobs remain future work.


## Stage 2.3 — Direct Excel workbook import

- Added local `.xlsx` parsing to the shared import pipeline; no CDN, API, or remote upload is used.
- Reads the first worksheet, shared strings, inline strings, sparse cell references and cached cell values.
- Converts numeric Excel date serials to `YYYY-MM-DD` after the user maps a source column to the date field, including manually mapped date headers.
- Reuses the existing header mapping, row-level validation, duplicate screening, preview, append/replace and rejected-row report flow.
- Updated the upload UI and documentation.
- Adds a 25 MB expanded-workbook safety limit in addition to the 5 MB upload limit.
- Scope limitation: `.xls`, `.xlsm`, encrypted/password-protected workbooks and worksheet selection are not supported.
- Regression suite: 22/22 tests pass, including generated `.xlsx` coverage and a 33-row sample workbook imported with zero rejected rows; invalid ZIP input is also rejected cleanly.


## Stage 2.3.1 — Browser startup reliability fix

- Embedded the BizLens core module into `index.html` so the browser app no longer depends on a separate relative script request when opened directly from an extracted ZIP.
- Retained `bizlens-core.js` as the canonical Node/test module; both copies must be kept in sync when changing core logic.
- Added a visible startup error panel if UI initialization fails, instead of leaving controls apparently inactive without explanation.
- Simplified the run instructions: extract the ZIP and open `index.html`.

## Stage 2.3.2 – Overview action visibility

- Added a dedicated **Upload Excel** action to the Overview page; it opens the file picker filtered to `.xlsx` workbooks.
- Renamed the Overview export action to **Export CSV** so its output format is explicit.
- Added **Manage / delete records** on Overview, navigating to Data Manager where each transaction has its own Delete action.
- Kept whole-dataset **Clear data** separate from individual record deletion in Data Manager.
- Preserved the shared CSV/XLSX import review pipeline and existing record-level deletion safeguards.
## Stage 2.4 — Product Master & SKU Reconciliation (Tasks 2.4.1–2.4.6)

- **2.4.1 Architecture & Storage Migration:** Defined canonical `Product`, `Alias`, and transaction `master_product_id` separation; implemented safe `bizlens.transactions.v1` → `bizlens.workspace.v2` migration without overwriting or deleting legacy `v1` data.
- **2.4.2 Product Master Core:** Added permanent internal `PRD-...` IDs, optional case-insensitive unique SKUs, safe deactivation (preserving historical transactions), alias management with cross-product conflict/ambiguity detection, and deterministic candidate matching (no fuzzy auto-merging).
- **2.4.3 Product Master UI:** Added the **Product master** workspace tab with KPIs, search/status filtering, Add/Edit product modal, Alias manager modal with ambiguity warnings, and Deactivate/Reactivate controls.
- **2.4.4 Import Reconciliation:** Integrated Product Master matching into the shared CSV/XLSX import review modal—auto-suggesting exact SKU/name/alias matches while requiring manual review for ambiguous, inactive, or unmatched items.
- **2.4.5 Analytics Integration:** Updated `productGroup` and `totalMetrics` to consolidate metrics under canonical Product Master identities when `master_product_id` is linked, while visibly flagging unlinked groups as `Unresolved`.
- **2.4.6 Regression & Node Compatibility:** Added Node `zlib.inflateRawSync` fallback for `.xlsx` `deflate-raw` in Node 18 environments and expanded the automated regression suite to 36/36 passing tests.
## Stage 2.5 — Import History & Audit Trail

- **Import History Store:** Extended `bizlens.workspace.v2` with backward-compatible `importHistory` tracking (`IMP-...` ID, filename, source type, worksheet, mode, row counts, reconciliation summary, and capped rejected-row samples).
- **Data Manager UI:** Added the **Import history** audit table in Data Manager with per-import rejected-row CSV download (`buildRejectedRowsReport`).
- **Automated Tests:** Expanded regression suite to 38/38 passing tests.
## Stage 2.6 — Analytics Reliability & Stage 2 Sign-off

- **Precision & Edge-Case Hardening:** Added deterministic 4-decimal currency rounding (`roundCurrency`) to eliminate IEEE-754 floating-point drift on decimal prices/costs, verified 100% return-rate handling (`margin: null` without `NaN`), and confirmed mixed unit-cost isolation.
- **Workspace Resilience:** Hardened `loadWorkspaceState()` to filter out malformed product or alias entries in `v2` storage while preserving `rawBackup` and surfacing a data-quality warning.
- **Stage 2 Exit Verification:** 42/42 automated tests pass, `index.html` embedded core is synced byte-for-byte with `bizlens-core.js`, and Stage 2 (Better Data Management) is signed off and ready for Phase B (Full-Stack Architecture Design).
