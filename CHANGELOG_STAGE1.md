# BizLens — Stage 1 update log

## Updated in this revision

- Extracted deterministic business logic into `bizlens-core.js` so the browser app and automated tests use the same implementation.
- Centralized transaction validation for CSV and manual entry.
- Added strict `YYYY-MM-DD` calendar validation and finite numeric checks.
- Rejected missing/duplicate CSV headers, malformed quoting and inconsistent row widths.
- Added transaction-ID and transaction-fingerprint duplicate detection with user confirmation before skipping possible duplicates.
- Standardized product aggregation by normalized SKU/product ID, with normalized product name fallback.
- Prevented unreadable LocalStorage JSON from being silently replaced by demo data.
- Added raw-data backup before overwriting saved data that contains invalid records.
- Improved save failure handling so manual add/import/delete do not silently discard the previous in-memory list.
- Removed the accidental `index` field from the sample CSV template.
- Strengthened the proposed PostgreSQL model with tenant-safe composite foreign keys, per-tenant external transaction ID uniqueness, checks, indexes and baseline RLS policies.
- Updated README and architecture documentation to describe actual prototype scope and test execution.

## Verification

Run:

```bash
node --test tests/bizlens-core.test.js
```

Current result: 13 tests passed. `bizlens-core.js` and the inline application JavaScript also pass Node syntax checks.

The SQL schema is a proposed production design and has not been executed against a PostgreSQL server in this environment. The complete UI still requires a manual browser smoke test before deployment.
