from pathlib import Path
import unittest

from fastapi.testclient import TestClient

from app.main import app

ROOT = Path(__file__).resolve().parents[2]


class ImportApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_xlsx_import_preview_commit_and_analytics_parity(self):
        headers = {"X-Workspace-Id": "ws-xlsx-test"}
        xlsx_bytes = (ROOT / "sample-data.xlsx").read_bytes()

        prev = self.client.post(
            "/api/v1/imports/preview",
            files={"file": ("sample-data.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"mode": "append"},
            headers=headers,
        )
        self.assertEqual(prev.status_code, 200)
        body = prev.json()
        self.assertEqual(body["source_type"], "xlsx")
        self.assertEqual(body["counts"]["total_rows"], 33)
        self.assertEqual(body["counts"]["accepted_rows"], 33)
        self.assertEqual(body["counts"]["rejected_rows"], 0)
        self.assertEqual(len(body["reconciliation_groups"]), 7)

        decisions = {g["key"]: {"type": "create"} for g in body["reconciliation_groups"]}
        commit = self.client.post(
            f"/api/v1/imports/{body['job_id']}/commit",
            json={"mode": "append", "decisions": decisions},
            headers=headers,
        )
        self.assertEqual(commit.status_code, 200)
        self.assertEqual(commit.json()["reconciliation_summary"]["created"], 7)
        self.assertEqual(commit.json()["reconciliation_summary"]["linked"], 33)

        ov = self.client.get("/api/v1/analytics/overview", headers=headers)
        self.assertEqual(ov.json()["totals"]["revenue"], 736842)
        self.assertEqual(ov.json()["totals"]["profit"], 273942)
        self.assertEqual(ov.json()["totals"]["unresolvedRecords"], 0)

        hist = self.client.get("/api/v1/imports", headers=headers)
        self.assertEqual(len(hist.json()["items"]), 1)
        self.assertEqual(hist.json()["items"][0]["filename"], "sample-data.xlsx")

    def test_csv_rejected_rows_download_and_v2_migration(self):
        headers = {"X-Workspace-Id": "ws-csv-test"}
        csv_data = (
            "Date,Product,Qty,Price\n"
            "2026-12-01,Ball Pen,5,10\n"
            "2026-02-30,Bad Date Pen,2,10\n"
        ).encode("utf-8")

        prev = self.client.post(
            "/api/v1/imports/preview",
            files={"file": ("mixed.csv", csv_data, "text/csv")},
            data={"mode": "append"},
            headers=headers,
        )
        self.assertEqual(prev.status_code, 200)
        body = prev.json()
        self.assertEqual(body["counts"]["accepted_rows"], 1)
        self.assertEqual(body["counts"]["rejected_rows"], 1)

        rej = self.client.get(f"/api/v1/imports/{body['job_id']}/rejected.csv", headers=headers)
        self.assertEqual(rej.status_code, 200)
        self.assertIn("source_row,errors", rej.text)
        self.assertIn("Bad Date Pen", rej.text)

        mig_headers = {"X-Workspace-Id": "ws-mig-test"}
        mig = self.client.post(
            "/api/v1/workspaces/import-local-v2",
            json={
                "schemaVersion": 2,
                "products": [{"id": "PRD-1", "name": "Notebook", "sku": "NB1", "category": "Notebooks"}],
                "aliases": [{"id": "ALS-1", "product_id": "PRD-1", "alias": "NB Classic"}],
                "transactions": [{
                    "transaction_id": "TX-M1", "date": "2026-12-01", "product_id": "NB1",
                    "master_product_id": "PRD-1", "product_name": "NB Classic",
                    "quantity": 4, "returned_units": 0, "unit_price": 50, "unit_cost": 30,
                }],
                "importHistory": [],
            },
            headers=mig_headers,
        )
        self.assertEqual(mig.status_code, 200)
        self.assertEqual(mig.json()["migrated_products"], 1)
        self.assertEqual(mig.json()["migrated_transactions"], 1)
        self.assertEqual(mig.json()["totals"]["revenue"], 200)
        self.assertEqual(mig.json()["totals"]["profit"], 80)


if __name__ == "__main__":
    unittest.main()
