import os
import unittest

from fastapi.testclient import TestClient

from app.main import app


class AuthRbacTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self._prev_require_auth = os.environ.get("BIZLENS_REQUIRE_AUTH")
        os.environ["BIZLENS_REQUIRE_AUTH"] = "1"

    def tearDown(self):
        if self._prev_require_auth is None:
            os.environ.pop("BIZLENS_REQUIRE_AUTH", None)
        else:
            os.environ["BIZLENS_REQUIRE_AUTH"] = self._prev_require_auth

    def test_register_login_and_rbac_enforcement(self):
        # Unauthenticated request returns 401
        unauth = self.client.get("/api/v1/products", headers={"X-Workspace-Id": "ws-any"})
        self.assertEqual(unauth.status_code, 401)

        # Register owner
        owner = self.client.post(
            "/api/v1/auth/register",
            json={"email": "owner@bizlens.test", "password": "Password123!", "workspace_name": "Acme Retail"},
        )
        self.assertEqual(owner.status_code, 201)
        owner_token = owner.json()["access_token"]
        ws_id = owner.json()["workspace"]["id"]

        # Register viewer user
        viewer = self.client.post(
            "/api/v1/auth/register",
            json={"email": "viewer@bizlens.test", "password": "Password123!"},
        )
        self.assertEqual(viewer.status_code, 201)
        viewer_token = viewer.json()["access_token"]

        # Viewer cannot access owner's workspace before being added (403)
        denied = self.client.get(
            "/api/v1/products",
            headers={"Authorization": f"Bearer {viewer_token}", "X-Workspace-Id": ws_id},
        )
        self.assertEqual(denied.status_code, 403)

        # Owner adds viewer to Acme Retail
        added = self.client.post(
            f"/api/v1/workspaces/{ws_id}/members",
            json={"email": "viewer@bizlens.test", "role": "viewer"},
            headers={"Authorization": f"Bearer {owner_token}"},
        )
        self.assertEqual(added.status_code, 201)

        # Viewer can read products, but cannot create products (403)
        can_read = self.client.get(
            "/api/v1/products",
            headers={"Authorization": f"Bearer {viewer_token}", "X-Workspace-Id": ws_id},
        )
        self.assertEqual(can_read.status_code, 200)

        cannot_write = self.client.post(
            "/api/v1/products",
            json={"name": "Blocked Pen"},
            headers={"Authorization": f"Bearer {viewer_token}", "X-Workspace-Id": ws_id},
        )
        self.assertEqual(cannot_write.status_code, 403)

        # Owner login works and can create product
        login = self.client.post(
            "/api/v1/auth/login",
            json={"email": "owner@bizlens.test", "password": "Password123!"},
        )
        self.assertEqual(login.status_code, 200)
        created = self.client.post(
            "/api/v1/products",
            json={"name": "Owner Pen", "sku": "OWN1"},
            headers={"Authorization": f"Bearer {login.json()['access_token']}", "X-Workspace-Id": ws_id},
        )
        self.assertEqual(created.status_code, 201)


if __name__ == "__main__":
    unittest.main()
