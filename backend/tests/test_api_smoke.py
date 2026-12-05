import unittest

from fastapi.testclient import TestClient

from app.main import app


class ApiSmokeTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_health_and_tenant_isolated_product_master_and_analytics(self):
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "ok")

        headers_a = {"X-Workspace-Id": "ws-alpha"}
        headers_b = {"X-Workspace-Id": "ws-beta"}

        p1 = self.client.post("/api/v1/products", json={"name": "Octane Pen", "sku": "PEN101", "category": "Pens"}, headers=headers_a)
        self.assertEqual(p1.status_code, 201)
        prd_id = p1.json()["id"]

        # Duplicate SKU in same workspace returns 409 DUPLICATE_SKU
        dup = self.client.post("/api/v1/products", json={"name": "Another Pen", "sku": "pen101"}, headers=headers_a)
        self.assertEqual(dup.status_code, 409)
        self.assertEqual(dup.json()["error"]["code"], "DUPLICATE_SKU")

        # Same SKU in different workspace is isolated and allowed
        other_ws = self.client.post("/api/v1/products", json={"name": "Octane Pen", "sku": "PEN101"}, headers=headers_b)
        self.assertEqual(other_ws.status_code, 201)

        # Add transaction linked to master_product_id and verify analytics overview
        tx = self.client.post(
            "/api/v1/transactions",
            json={
                "date": "2026-12-01",
                "product_id": "PEN101",
                "master_product_id": prd_id,
                "product_name": "Octane Ball Pen",
                "quantity": 10,
                "returned_units": 1,
                "unit_price": 10,
                "unit_cost": 6,
            },
            headers=headers_a,
        )
        self.assertEqual(tx.status_code, 201)

        ov = self.client.get("/api/v1/analytics/overview", headers=headers_a)
        self.assertEqual(ov.status_code, 200)
        self.assertEqual(ov.json()["totals"]["revenue"], 90)
        self.assertEqual(ov.json()["totals"]["profit"], 36)
        self.assertEqual(ov.json()["top_products"][0]["key"], "Octane Pen")

        # Beta workspace remains empty
        ov_b = self.client.get("/api/v1/analytics/overview", headers=headers_b)
        self.assertEqual(ov_b.json()["totals"]["records"], 0)


if __name__ == "__main__":
    unittest.main()
