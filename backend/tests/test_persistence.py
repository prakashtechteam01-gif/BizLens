import tempfile
import unittest
from pathlib import Path

from app.services.auth_service import AuthService
from app.services.workspace_store import WorkspaceStore


class PersistenceRoundTripTests(unittest.TestCase):
    def test_auth_and_workspace_data_survive_server_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            auth_file = str(Path(tmp) / "auth.json")
            ws_file = str(Path(tmp) / "workspace.json")

            # Session 1: register user, create product + transaction
            auth1 = AuthService(state_file=auth_file)
            reg = auth1.register(email="dev@bizlens.test", password="Password123!", workspace_name="Dev Mart")
            ws_id = reg["workspace"]["id"]

            store1 = WorkspaceStore(state_file=ws_file)
            prod = store1.create_product(ws_id, {"name": "Classmate Notebook", "sku": "NB201", "category": "Notebooks"})
            store1.add_alias(ws_id, prod["id"], "Classmate 172p")
            store1.add_transaction(ws_id, {
                "date": "2026-12-05",
                "product_id": "NB201",
                "master_product_id": prod["id"],
                "product_name": "Classmate 172p",
                "quantity": 4,
                "unit_price": 55,
                "unit_cost": 35,
            })

            # Session 2: simulate uvicorn restart with fresh instances
            auth2 = AuthService(state_file=auth_file)
            login = auth2.login(email="dev@bizlens.test", password="Password123!")
            self.assertEqual(login["workspaces"][0]["id"], ws_id)

            store2 = WorkspaceStore(state_file=ws_file)
            prods = store2.list_products(ws_id)
            self.assertEqual(len(prods["items"]), 1)
            self.assertEqual(prods["items"][0]["name"], "Classmate Notebook")

            ov = store2.analytics_overview(ws_id)
            self.assertEqual(ov["totals"]["revenue"], 220)
            self.assertEqual(ov["totals"]["profit"], 80)


if __name__ == "__main__":
    unittest.main()
