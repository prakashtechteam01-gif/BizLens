"""Unified CSV & XLSX Import Engine with JS parity."""

from __future__ import annotations

import csv
from datetime import date, datetime
import io
import re
from typing import Any

from openpyxl import load_workbook

from app.analytics.core import (
    _text,
    match_product_candidates,
    normalize_alias_text,
    product_group,
    validate_transaction,
)
from app.core.errors import BizLensError

REQUIRED = ["date", "product_name", "quantity", "unit_price"]
IMPORT_FIELDS = [
    "transaction_id", "date", "product_id", "product_name", "category",
    "region", "quantity", "returned_units", "unit_price", "unit_cost",
]
HEADER_ALIASES = {
    "transaction_id": ["transaction_id", "transaction id", "id", "order_id", "invoice_id"],
    "date": ["date", "transaction_date", "transaction date", "sale_date", "order_date"],
    "product_id": ["product_id", "product id", "sku", "item_code", "item id"],
    "product_name": ["product_name", "product name", "product", "item", "item_name"],
    "category": ["category", "product_category", "product category"],
    "region": ["region", "location", "sales_region", "city", "state"],
    "quantity": ["quantity", "qty", "units", "units_sold", "sold_quantity"],
    "returned_units": ["returned_units", "returned units", "returns", "return_qty", "quantity_returned"],
    "unit_price": ["unit_price", "unit price", "selling_price", "selling price", "price", "sale_price"],
    "unit_cost": ["unit_cost", "unit cost", "cost_per_unit", "cost per unit", "cost"],
}


def normalize_header(value: Any) -> str:
    s = _text(value).lower().replace("-", "_")
    s = re.sub(r"[^a-z0-9_ ]", "", s)
    return re.sub(r"\s+", "_", s)


def suggest_column_mapping(headers: list[str]) -> dict[str, Any]:
    mapping: dict[str, str] = {}
    used: set[int] = set()
    ambiguous: list[dict[str, Any]] = []
    for field in IMPORT_FIELDS:
        aliases = {normalize_header(a) for a in HEADER_ALIASES[field]}
        matches = [(idx, h) for idx, h in enumerate(headers) if normalize_header(h) in aliases]
        if len(matches) == 1 and matches[0][0] not in used:
            mapping[field] = matches[0][1]
            used.add(matches[0][0])
        elif len(matches) > 1:
            ambiguous.append({"field": field, "headers": [h for _, h in matches]})
    return {"mapping": mapping, "ambiguous": ambiguous}


def parse_csv_document(raw_bytes: bytes) -> dict[str, Any]:
    text_data = raw_bytes.decode("utf-8-sig")
    if not text_data.strip():
        raise BizLensError("EMPTY_FILE", "The CSV file is empty.", 400)
    reader = csv.reader(io.StringIO(text_data), strict=True)
    try:
        all_rows = [r for r in reader if any(cell.strip() != "" for cell in r)]
    except csv.Error as exc:
        raise BizLensError("MALFORMED_CSV", f"Malformed CSV: {exc}", 400) from exc
    if len(all_rows) < 2:
        raise BizLensError("INVALID_CSV", "CSV must contain a header row and at least one transaction row.", 400)
    headers = [re.sub(r"\s+", "_", h.strip().lower()) for h in all_rows[0]]
    if any(not h for h in headers):
        raise BizLensError("INVALID_CSV", "CSV contains an empty column header.", 400)
    if len(set(headers)) != len(headers):
        raise BizLensError("INVALID_CSV", "CSV contains duplicate column headers.", 400)
    parsed_rows = []
    for idx, values in enumerate(all_rows[1:], start=2):
        if len(values) != len(headers):
            raise BizLensError("INVALID_CSV", f"CSV row {idx} has {len(values)} fields; expected {len(headers)}.", 400)
        parsed_rows.append({"sourceRow": idx, "values": {h: values[i].strip() for i, h in enumerate(headers)}})
    return {"headers": headers, "rows": parsed_rows, "totalRows": len(parsed_rows), "sourceType": "csv", "worksheet": None}


def _format_excel_cell(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, datetime):
        return val.date().isoformat()
    if isinstance(val, date):
        return val.isoformat()
    if isinstance(val, bool):
        return "TRUE" if val else "FALSE"
    return str(val).strip()


def parse_xlsx_document(raw_bytes: bytes) -> dict[str, Any]:
    if not raw_bytes:
        raise BizLensError("EMPTY_FILE", "The Excel file is empty or unreadable.", 400)
    try:
        wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
    except Exception as exc:
        raise BizLensError("INVALID_XLSX", f"Could not read .xlsx workbook: {exc}", 400) from exc
    if not wb.sheetnames:
        raise BizLensError("INVALID_XLSX", "No worksheet was found in this Excel workbook.", 400)
    ws = wb[wb.sheetnames[0]]
    raw_rows = list(ws.iter_rows(values_only=True))
    header_idx = next((i for i, r in enumerate(raw_rows) if any(_format_excel_cell(c) != "" for c in r)), None)
    if header_idx is None:
        raise BizLensError("INVALID_XLSX", "The first worksheet has no header row.", 400)
    headers = [_format_excel_cell(c) for c in raw_rows[header_idx]]
    while headers and not headers[-1]:
        headers.pop()
    if not headers or any(not h for h in headers):
        raise BizLensError("INVALID_XLSX", "Excel contains an empty column header.", 400)
    norm_headers = [normalize_header(h) for h in headers]
    if len(set(norm_headers)) != len(norm_headers):
        raise BizLensError("INVALID_XLSX", "Excel contains duplicate column headers.", 400)
    parsed_rows = []
    for row_num, r in enumerate(raw_rows[header_idx + 1:], start=header_idx + 2):
        cells = [_format_excel_cell(c) for c in r]
        if not any(c != "" for c in cells):
            continue
        values = {h: (cells[i] if i < len(cells) else "") for i, h in enumerate(headers)}
        parsed_rows.append({"sourceRow": row_num, "values": values})
    if not parsed_rows:
        raise BizLensError("INVALID_XLSX", "The first worksheet must contain a header row and at least one transaction row.", 400)
    return {"headers": headers, "rows": parsed_rows, "totalRows": len(parsed_rows), "sourceType": "xlsx", "worksheet": ws.title}


def _fingerprint(t: dict[str, Any]) -> str:
    prod = product_group(t)["id"]
    cost_key = "no-cost" if t.get("unit_cost") is None or t.get("unit_cost") == "" else str(float(t["unit_cost"]))
    return "|".join([
        _text(t.get("date")), prod, str(float(t["quantity"])), str(float(t.get("returned_units") or 0)),
        str(float(t["unit_price"])), cost_key, _text(t.get("category")).lower(), _text(t.get("region")).lower(),
    ])


def find_duplicates(existing: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ids = {_text(t.get("transaction_id")) for t in existing if _text(t.get("transaction_id"))}
    fps = {_fingerprint(t) for t in existing}
    dups = []
    for idx, t in enumerate(incoming):
        tid = _text(t.get("transaction_id"))
        fp = _fingerprint(t)
        if (tid and tid in ids) or fp in fps:
            dups.append({"incomingIndex": idx, "transaction_id": tid, "reason": "transaction_id" if (tid and tid in ids) else "matching_record"})
        else:
            if tid:
                ids.add(tid)
            fps.add(fp)
    return dups


def preview_import(document: dict[str, Any], mapping: dict[str, str], existing: list[dict[str, Any]], mode: str = "append") -> dict[str, Any]:
    selected: dict[str, str] = {}
    used: dict[str, str] = {}
    for field in IMPORT_FIELDS:
        header = mapping.get(field)
        if header:
            if header not in document["headers"]:
                raise BizLensError("INVALID_MAPPING", f'Mapped column "{header}" does not exist.', 400)
            if header in used:
                raise BizLensError("INVALID_MAPPING", f'Column "{header}" is mapped to both {used[header]} and {field}.', 400)
            used[header] = field
            selected[field] = header
    missing = [f for f in REQUIRED if f not in selected]
    if missing:
        raise BizLensError("INVALID_MAPPING", f"Map the required field(s): {', '.join(missing)}.", 400)

    accepted = []
    rejected = []
    for row in document["rows"]:
        raw = {field: (row["values"][selected[field]] if field in selected else "") for field in IMPORT_FIELDS}
        try:
            tx = validate_transaction(raw, f"Row {row['sourceRow']}")
            tx["_sourceRow"] = row["sourceRow"]
            accepted.append(tx)
        except ValueError as exc:
            rejected.append({"sourceRow": row["sourceRow"], "values": row["values"], "errors": [str(exc)]})

    dup_pool = [] if mode == "replace" else existing
    duplicates = find_duplicates(dup_pool, accepted)
    dup_set = {d["incomingIndex"] for d in duplicates}
    unique = [{k: v for k, v in t.items() if k != "_sourceRow"} for i, t in enumerate(accepted) if i not in dup_set]
    return {
        "accepted": unique,
        "rejected": rejected,
        "duplicates": duplicates,
        "totalRows": document["totalRows"],
        "mapping": selected,
    }


def reconcile_import_products(accepted: list[dict[str, Any]], products: list[dict[str, Any]], aliases: list[dict[str, Any]]) -> dict[str, Any]:
    groups_map: dict[str, dict[str, Any]] = {}
    for idx, t in enumerate(accepted):
        sku = _text(t.get("product_id"))
        name = _text(t.get("product_name"))
        key = f"sku:{sku.lower()}" if sku else f"name:{normalize_alias_text(name)}"
        if key not in groups_map:
            match = match_product_candidates(products, aliases, sku=sku, name=name)
            groups_map[key] = {
                "key": key,
                "sku": sku or None,
                "product_name": name,
                "category": _text(t.get("category")) or "Uncategorised",
                "count": 0,
                "indices": [],
                "status": match["status"],
                "matchedBy": match["matchedBy"],
                "candidates": match["candidates"],
                "suggestedProductId": match["candidates"][0]["id"] if (match["status"] == "matched" and match["candidates"]) else None,
            }
        groups_map[key]["count"] += 1
        groups_map[key]["indices"].append(idx)
    groups = list(groups_map.values())
    return {
        "groups": groups,
        "summary": {
            "totalGroups": len(groups),
            "matched": sum(1 for g in groups if g["status"] == "matched"),
            "needsReview": sum(1 for g in groups if g["status"] == "review"),
            "ambiguous": sum(1 for g in groups if g["status"] == "ambiguous"),
            "unmatched": sum(1 for g in groups if g["status"] == "unmatched"),
        },
    }


def build_rejected_csv(rejected: list[dict[str, Any]], headers: list[str]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["source_row", "errors", *headers])
    for r in rejected:
        vals = r.get("values", {})
        writer.writerow([r.get("sourceRow", ""), "; ".join(r.get("errors", [])), *[vals.get(h, "") for h in headers]])
    return "\ufeff" + buf.getvalue()
