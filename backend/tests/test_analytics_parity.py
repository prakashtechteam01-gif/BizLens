import csv
from pathlib import Path
import unittest

from app.analytics.core import (
    aggregate_products,
    match_product_candidates,
    total_metrics,
    tx_metrics,
    validate_transaction,
)

ROOT = Path(__file__).resolve().parents[2]


class AnalyticsParityTests(unittest.TestCase):
    def test_sample_data_csv_matches_js_core_totals_exactly(self):
        with (ROOT / "sample-data.csv").open("r", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        validated = [validate_transaction(r, f"Row {i + 2}") for i, r in enumerate(rows)]
        totals = total_metrics(validated)
        self.assertEqual(totals["records"], 33)
        self.assertEqual(totals["products"], 7)
        self.assertEqual(totals["revenue"], 736842)
        self.assertEqual(totals["profit"], 273942)

    def test_decimal_rounding_avoids_float_drift(self):
        tx = validate_transaction({
            "date": "2026-12-01",
            "product_name": "Decimal Item",
            "quantity": 3,
            "unit_price": 19.99,
            "unit_cost": 10.15,
        })
        m = tx_metrics(tx)
        self.assertEqual(m["revenue"], 59.97)
        self.assertEqual(m["cost"], 30.45)
        self.assertEqual(m["profit"], 29.52)

    def test_full_return_rate_and_missing_cost_behavior(self):
        full_return = validate_transaction({
            "date": "2026-12-01",
            "product_name": "Returned Item",
            "quantity": 5,
            "returned_units": 5,
            "unit_price": 100,
            "unit_cost": 60,
        })
        agg = aggregate_products([full_return])[0]
        self.assertEqual(agg["net"], 0)
        self.assertEqual(agg["revenue"], 0)
        self.assertIsNone(agg["margin"])
        self.assertEqual(agg["returnRate"], 100.0)

        no_cost = validate_transaction({
            "date": "2026-12-01",
            "product_name": "No Cost Item",
            "quantity": 2,
            "unit_price": 50,
            "unit_cost": None,
        })
        self.assertIsNone(total_metrics([full_return, no_cost])["profit"])

    def test_master_product_consolidation_and_ambiguity_matching(self):
        products = [
            {"id": "PRD-1", "name": "Classmate 100p", "sku": "NB100", "category": "Notebooks", "active": True},
            {"id": "PRD-2", "name": "Classmate 200p", "sku": "NB200", "category": "Notebooks", "active": True},
        ]
        aliases = [
            {"id": "ALS-1", "product_id": "PRD-1", "alias": "Classmate"},
            {"id": "ALS-2", "product_id": "PRD-2", "alias": "Classmate"},
        ]
        self.assertEqual(match_product_candidates(products, aliases, sku="nb100")["status"], "matched")
        self.assertEqual(match_product_candidates(products, aliases, name="Classmate")["status"], "ambiguous")

        tx1 = validate_transaction({
            "date": "2026-12-01", "master_product_id": "PRD-1", "product_name": "Classmate A",
            "quantity": 2, "unit_price": 50, "unit_cost": 30,
        })
        tx2 = validate_transaction({
            "date": "2026-12-02", "master_product_id": "PRD-1", "product_name": "Classmate B",
            "quantity": 3, "unit_price": 50, "unit_cost": 30,
        })
        grouped = aggregate_products([tx1, tx2], products)
        self.assertEqual(len(grouped), 1)
        self.assertEqual(grouped[0]["key"], "Classmate 100p")
        self.assertEqual(grouped[0]["revenue"], 250)
        self.assertEqual(grouped[0]["profit"], 100)


if __name__ == "__main__":
    unittest.main()
