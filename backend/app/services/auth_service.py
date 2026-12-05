"""Authentication and workspace RBAC service."""

from __future__ import annotations

import json
import os
from pathlib import Path
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from app.core.errors import BizLensError
from app.core.security import ROLE_PERMISSIONS, create_access_token, hash_password, verify_password


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class AuthService:
    def __init__(self, state_file: str | None = None) -> None:
        self._state_file = state_file if state_file is not None else os.getenv("BIZLENS_AUTH_STATE_FILE", ".bizlens_auth_state.json")
        self._users: dict[str, dict[str, Any]] = {}
        self._users_by_email: dict[str, str] = {}
        self._workspaces: dict[str, dict[str, Any]] = {}
        self._memberships: dict[tuple[str, str], str] = {}
        self._load()

    def _load(self) -> None:
        if not self._state_file or self._state_file == ":memory:" or os.getenv("BIZLENS_DISABLE_DISK_PERSIST") == "1":
            return
        p = Path(self._state_file)
        if not p.exists():
            return
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            self._users = data.get("users", {})
            self._users_by_email = data.get("users_by_email", {})
            self._workspaces = data.get("workspaces", {})
            self._memberships = {tuple(k.split("|", 1)): v for k, v in data.get("memberships", {}).items()}
        except Exception:
            pass

    def _save(self) -> None:
        if not self._state_file or self._state_file == ":memory:" or os.getenv("BIZLENS_DISABLE_DISK_PERSIST") == "1":
            return
        payload = {
            "users": self._users,
            "users_by_email": self._users_by_email,
            "workspaces": self._workspaces,
            "memberships": {f"{k[0]}|{k[1]}": v for k, v in self._memberships.items()},
        }
        Path(self._state_file).write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def register(self, *, email: str, password: str, display_name: str = "", workspace_name: str = "") -> dict[str, Any]:
        norm_email = email.strip().lower()
        if not norm_email or "@" not in norm_email:
            raise BizLensError("INVALID_EMAIL", "A valid email address is required.", 400)
        if norm_email in self._users_by_email:
            raise BizLensError("EMAIL_EXISTS", "An account with this email already exists.", 409)

        user_id = str(uuid4())
        user = {
            "id": user_id,
            "email": norm_email,
            "display_name": display_name.strip() or norm_email.split("@")[0],
            "password_hash": hash_password(password),
            "created_at": _now_iso(),
        }
        self._users[user_id] = user
        self._users_by_email[norm_email] = user_id

        ws_title = workspace_name.strip() or f"{user['display_name']}'s Workspace"
        workspace = self.create_workspace(user_id=user_id, name=ws_title)
        self._save()
        token = create_access_token(user_id=user_id, email=norm_email)
        return {
            "user": {"id": user_id, "email": norm_email, "display_name": user["display_name"]},
            "workspace": workspace,
            "access_token": token,
            "token_type": "bearer",
        }

    def login(self, *, email: str, password: str) -> dict[str, Any]:
        norm_email = email.strip().lower()
        user_id = self._users_by_email.get(norm_email)
        user = self._users.get(user_id) if user_id else None
        if not user or not verify_password(password, user["password_hash"]):
            raise BizLensError("INVALID_CREDENTIALS", "Invalid email or password.", 401)
        token = create_access_token(user_id=user["id"], email=norm_email)
        return {
            "user": {"id": user["id"], "email": norm_email, "display_name": user["display_name"]},
            "workspaces": self.list_workspaces(user["id"]),
            "access_token": token,
            "token_type": "bearer",
        }

    def create_workspace(self, *, user_id: str, name: str, business_type: str | None = None) -> dict[str, Any]:
        if user_id not in self._users:
            raise BizLensError("USER_NOT_FOUND", "User not found.", 404)
        ws_id = str(uuid4())
        ws = {
            "id": ws_id,
            "name": name.strip() or "My Business",
            "business_type": business_type,
            "base_currency": "INR",
            "created_at": _now_iso(),
        }
        self._workspaces[ws_id] = ws
        self._memberships[(ws_id, user_id)] = "owner"
        self._save()
        return {**ws, "role": "owner"}

    def list_workspaces(self, user_id: str) -> list[dict[str, Any]]:
        out = []
        for (ws_id, uid), role in self._memberships.items():
            if uid == user_id and ws_id in self._workspaces:
                out.append({**self._workspaces[ws_id], "role": role})
        return out

    def add_member(self, *, actor_user_id: str, tenant_id: str, email: str, role: str) -> dict[str, Any]:
        self.authorize(user_id=actor_user_id, tenant_id=tenant_id, permission="manage_members")
        if role not in ROLE_PERMISSIONS:
            raise BizLensError("INVALID_ROLE", f'Unsupported role "{role}".', 400)
        target_uid = self._users_by_email.get(email.strip().lower())
        if not target_uid:
            raise BizLensError("USER_NOT_FOUND", f'No user found with email "{email}".', 404)
        self._memberships[(tenant_id, target_uid)] = role
        self._save()
        return {"tenant_id": tenant_id, "user_id": target_uid, "email": email.strip().lower(), "role": role}

    def authorize(self, *, user_id: str, tenant_id: str, permission: str) -> str:
        role = self._memberships.get((tenant_id, user_id))
        if not role:
            raise BizLensError("FORBIDDEN", "You do not have access to this workspace.", 403)
        if permission not in ROLE_PERMISSIONS.get(role, set()):
            raise BizLensError("FORBIDDEN", f'Role "{role}" lacks "{permission}" permission.', 403)
        return role
