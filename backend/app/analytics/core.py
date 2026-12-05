"""Deterministic BizLens analytics, validation, and Product Master core.

Maintains 100% calculation and validation parity with bizlens-core.js.
"""

from __future__ import annotations

from datetime import date as dt_date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import math
import re
from typing import Any
from uuid import uuid4

QUANT_4 = Decimal("0.0001")


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def normalize_alias_text(value: Any) -> str:
    return re.sub(r"\s+", " ", _text(value).lower())


def make_id(prefix: str = "TX") -> str:
    return f"{prefix}-{uuid4()}"


def round_currency(value: float | int | Decimal) -> float:
    dec = value if isinstance(value, Decimal) else Decimal(str(value))
    rounded = dec.quantize(QUANT_4, rounding=ROUND_HALF_UP)
    if rounded == rounded.to_integral_value():
        return float(int(rounded)) if abs(rounded) > 2**53 else int(rounded)
    return float(rounded)


def _to_decimal(value: Any, label: str, *, min_value: Decimal | None = Decimal("0"), allow_null: bool = False) -> Decimal | None:
    if (value is None or value == "") and allow_null:
        return None
    if value is None or value == "":
        raise ValueError(f"{label} is required.")
    if isinstance(value, bool):
        raise ValueError(f"{label} must be a finite number.")
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"{label} must be a finite number.") from exc
    if not dec.is_finite():
        raise ValueError(f"{label} must be a finite number.")
    if min_value is not None and dec < min_value:
        raise ValueError(f"{label} must be greater than or equal to {min_value}.")
    return dec


def validate_date(value: Any) -> str:
    raw = _text(value)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        raise ValueError("date must use the YYYY-MM-DD format.")
    y, m, d = (int(p) for p in raw.split("-"))
    try:
        dt_date(y, m, d)
    except ValueError as exc:
        raise ValueError("date is not a valid calendar date.") from exc
    return raw


def validate_transaction(raw: dict[str, Any], label: str = "Transaction") -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ValueError(f"{label}: expected a transaction object.")
    date_str = validate_date(raw.get("date"))
    product_name = _text(raw.get("product_name"))
    if not product_name:
        raise ValueError(f"{label}: product_name is required.")
    if len(product_name) > 100:
        raise ValueError(f"{label}: product_name must be 100 characters or fewer.")

    quantity = _to_decimal(raw.get("quantity"), f"{label}: quantity", min_value=Decimal("0.0000001"))
    ret_raw = raw.get("returned_units")
    returned_units = Decimal("0") if (ret_raw is None or ret_raw == "") else _to_decimal(ret_raw, f"{label}: returned_units", min_value=Decimal("0"))
    if returned_units > quantity:
        raise ValueError(f"{label}: returned_units cannot exceed quantity.")

    unit_price = _to_decimal(raw.get("unit_price"), f"{label}: unit_price", min_value=Decimal("0"))
    unit_cost = _to_decimal(raw.get("unit_cost"), f"{label}: unit_cost", min_value=Decimal("0"), allow_null=True)

    product_id = _text(raw.get("product_id"))
    master_product_id = _text(raw.get("master_product_id"))
    transaction_id = _text(raw.get("transaction_id")) or make_id("TX")

    if len(transaction_id) > 120:
        raise ValueError(f"{label}: transaction_id must be 120 characters or fewer.")
    if len(product_id) > 60:
        raise ValueError(f"{label}: product_id must be 60 characters or fewer.")
    if len(master_product_id) > 60:
        raise ValueError(f"{label}: master_product_id must be 60 characters or fewer.")

    result: dict[str, Any] = {
        "transaction_id": transaction_id,
        "date": date_str,
        "product_id": product_id,
        "product_name": product_name,
        "category": _text(raw.get("category")) or "Uncategorised",
        "region": _text(raw.get("region")) or "Unspecified",
        "quantity": round_currency(quantity),
        "returned_units": round_currency(returned_units),
        "unit_price": round_currency(unit_price),
        "unit_cost": None if unit_cost is None else round_currency(unit_cost),
    }
    if master_product_id:
        result["master_product_id"] = master_product_id
    return result


def tx_metrics(t: dict[str, Any]) -> dict[str, Any]:
    quantity = Decimal(str(t["quantity"]))
    returned = Decimal(str(t.get("returned_units") or 0))
    price = Decimal(str(t["unit_price"]))
    net = (quantity - returned).quantize(QUANT_4, rounding=ROUND_HALF_UP)

    raw_cost = t.get("unit_cost")
    has_cost = raw_cost is not None and raw_cost != "" and math.isfinite(float(raw_cost))
    revenue = (net * price).quantize(QUANT_4, rounding=ROUND_HALF_UP)
    cost = (net * Decimal(str(raw_cost))).quantize(QUANT_4, rounding=ROUND_HALF_UP) if has_cost else None
    profit = (revenue - cost).quantize(QUANT_4, rounding=ROUND_HALF_UP) if has_cost and cost is not None else None

    return {
        "net": round_currency(net),
        "revenue": round_currency(revenue),
        "cost": None if cost is None else round_currency(cost),
        "profit": None if profit is None else round_currency(profit),
        "hasCost": has_cost,
        "returned": round_currency(returned),
    }


def product_group(t: dict[str, Any], products: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    master_id = _text(t.get("master_product_id"))
    if master_id:
        master = next((p for p in (products or []) if p.get("id") == master_id), None)
        return {
            "id": f"master:{master_id}",
            "label": master["name"] if master else (_text(t.get("product_name")) or master_id),
            "masterProductId": master_id,
            "category": master.get("category") if master else None,
            "isMasterLinked": True,
        }
    pid = _text(t.get("product_id")).lower()
    name = _text(t.get("product_name"))
    return {
        "id": f"sku:{pid}" if pid else f"name:{name.lower()}",
        "label": name or pid or "Unnamed product",
        "masterProductId": None,
        "category": None,
        "isMasterLinked": False,
    }


def aggregate_products(records: list[dict[str, Any]], products: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    groups: dict[str, dict[str, Any]] = {}
    for t in records:
        g = product_group(t, products)
        gid = g["id"]
        if gid not in groups:
            groups[gid] = {
                "id": gid,
                "key": g["label"],
                "masterProductId": g["masterProductId"],
                "masterCategory": g["category"],
                "isMasterLinked": g["isMasterLinked"],
                "quantity": Decimal("0"),
                "returned": Decimal("0"),
                "net": Decimal("0"),
                "revenue": Decimal("0"),
                "cost": Decimal("0"),
                "profit": Decimal("0"),
                "costCount": 0,
                "records": 0,
            }
        a = groups[gid]
        m = tx_metrics(t)
        a["quantity"] += Decimal(str(t["quantity"]))
        a["returned"] += Decimal(str(m["returned"]))
        a["net"] += Decimal(str(m["net"]))
        a["revenue"] += Decimal(str(m["revenue"]))
        a["records"] += 1
        if m["hasCost"]:
            a["cost"] += Decimal(str(m["cost"]))
            a["profit"] += Decimal(str(m["profit"]))
            a["costCount"] += 1

    out = []
    for a in groups.values():
        has_profit = a["costCount"] == a["records"] and a["records"] > 0
        rev_f = float(a["revenue"])
        qty_f = float(a["quantity"])
        prof_f = float(a["profit"]) if has_profit else None
        out.append({
            "id": a["id"],
            "key": a["key"],
            "masterProductId": a["masterProductId"],
            "masterCategory": a["masterCategory"],
            "isMasterLinked": a["isMasterLinked"],
            "quantity": round_currency(a["quantity"]),
            "returned": round_currency(a["returned"]),
            "net": round_currency(a["net"]),
            "revenue": round_currency(a["revenue"]),
            "cost": round_currency(a["cost"]),
            "profit": round_currency(a["profit"]) if has_profit else None,
            "margin": (prof_f / rev_f * 100) if (has_profit and rev_f and prof_f is not None) else None,
            "returnRate": (float(a["returned"]) / qty_f * 100) if qty_f else 0.0,
            "hasProfit": has_profit,
            "costCount": a["costCount"],
            "records": a["records"],
        })
    return out


def total_metrics(records: list[dict[str, Any]], products: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    revenue = Decimal("0")
    cost = Decimal("0")
    units = Decimal("0")
    qty = Decimal("0")
    returns = Decimal("0")
    profit_count = 0
    unresolved = 0
    distinct_products = set()

    for t in records:
        m = tx_metrics(t)
        revenue += Decimal(str(m["revenue"]))
        units += Decimal(str(m["net"]))
        qty += Decimal(str(t["quantity"]))
        returns += Decimal(str(m["returned"]))
        if m["hasCost"]:
            cost += Decimal(str(m["cost"]))
            profit_count += 1
        if not _text(t.get("master_product_id")):
            unresolved += 1
        distinct_products.add(product_group(t, products)["id"])

    all_costs = len(records) > 0 and profit_count == len(records)
    r_rev = round_currency(revenue)
    r_cost = round_currency(cost)
    r_profit = round_currency(revenue - cost) if all_costs else None
    return {
        "revenue": r_rev,
        "cost": r_cost,
        "profit": r_profit,
        "units": round_currency(units),
        "qty": round_currency(qty),
        "returns": round_currency(returns),
        "margin": (float(r_profit) / float(r_rev) * 100) if (all_costs and r_rev and r_profit is not None) else None,
        "products": len(distinct_products),
        "records": len(records),
        "costCount": profit_count,
        "unresolvedRecords": unresolved,
    }


def match_product_candidates(products: list[dict[str, Any]], aliases: list[dict[str, Any]], *, sku: str = "", name: str = "") -> dict[str, Any]:
    norm_sku = _text(sku).lower()
    norm_name = normalize_alias_text(name)
    if norm_sku:
        sku_matches = [p for p in products if p.get("sku") and _text(p["sku"]).lower() == norm_sku]
        if len(sku_matches) == 1:
            return {"status": "matched" if sku_matches[0].get("active", True) else "review", "matchedBy": "sku", "candidates": sku_matches}
    if norm_name:
        direct = [p for p in products if normalize_alias_text(p.get("name")) == norm_name]
        alias_ids = {a["product_id"] for a in aliases if normalize_alias_text(a.get("alias")) == norm_name}
        seen = {p["id"] for p in direct}
        candidates = list(direct)
        for p in products:
            if p["id"] in alias_ids and p["id"] not in seen:
                candidates.append(p)
                seen.add(p["id"])
        if len(candidates) == 1:
            return {"status": "matched" if candidates[0].get("active", True) else "review", "matchedBy": "name" if direct else "alias", "candidates": candidates}
        if len(candidates) > 1:
            return {"status": "ambiguous", "matchedBy": "name_or_alias", "candidates": candidates}
    return {"status": "unmatched", "matchedBy": None, "candidates": []}
