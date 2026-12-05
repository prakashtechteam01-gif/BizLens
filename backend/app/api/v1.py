from __future__ import annotations

import json
import os
from fastapi import APIRouter, File, Form, Header, UploadFile
from fastapi.responses import Response

from app.core.errors import BizLensError
from app.core.security import decode_access_token
from app.schemas.contracts import (
    AliasCreate,
    ImportCommitRequest,
    LocalV2MigrationPayload,
    LoginRequest,
    MemberAddRequest,
    ProductCreate,
    RegisterRequest,
    TransactionCreate,
    WorkspaceCreateRequest,
)
from app.services.auth_service import AuthService
from app.services.workspace_store import WorkspaceStore

router = APIRouter(prefix="/api/v1", tags=["bizlens-v1"])
store = WorkspaceStore()
auth_service = AuthService()


def _dump(m):
    return m.model_dump() if hasattr(m, "model_dump") else m.dict()


def _require_user(authorization: str | None) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise BizLensError("UNAUTHORIZED", "Authentication required.", 401)
    payload = decode_access_token(authorization.split(" ", 1)[1].strip())
    return str(payload["sub"])


def _resolve_tenant(x_workspace_id: str | None, authorization: str | None, permission: str) -> str:
    tenant_id = (x_workspace_id or "").strip() or "default-workspace"
    require_auth = os.getenv("BIZLENS_REQUIRE_AUTH", "0") == "1"
    if authorization or require_auth:
        user_id = _require_user(authorization)
        auth_service.authorize(user_id=user_id, tenant_id=tenant_id, permission=permission)
    return tenant_id


@router.post("/auth/register", status_code=201)
def register(body: RegisterRequest):
    return auth_service.register(**_dump(body))


@router.post("/auth/login")
def login(body: LoginRequest):
    return auth_service.login(**_dump(body))


@router.get("/workspaces")
def list_workspaces(authorization: str | None = Header(default=None)):
    user_id = _require_user(authorization)
    return {"items": auth_service.list_workspaces(user_id)}


@router.post("/workspaces", status_code=201)
def create_workspace(body: WorkspaceCreateRequest, authorization: str | None = Header(default=None)):
    user_id = _require_user(authorization)
    return auth_service.create_workspace(user_id=user_id, name=body.name, business_type=body.business_type)


@router.post("/workspaces/{workspace_id}/members", status_code=201)
def add_workspace_member(workspace_id: str, body: MemberAddRequest, authorization: str | None = Header(default=None)):
    actor_id = _require_user(authorization)
    return auth_service.add_member(actor_user_id=actor_id, tenant_id=workspace_id, email=body.email, role=body.role)


@router.get("/products")
def list_products(
    status: str = "all",
    q: str = "",
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "read")
    return store.list_products(tid, status=status, q=q)


@router.post("/products", status_code=201)
def create_product(
    body: ProductCreate,
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "write_products")
    return store.create_product(tid, _dump(body))


@router.post("/products/{product_id}/deactivate")
def deactivate_product(
    product_id: str,
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "write_products")
    return store.deactivate_product(tid, product_id)


@router.post("/products/{product_id}/aliases", status_code=201)
def add_alias(
    product_id: str,
    body: AliasCreate,
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "write_products")
    return store.add_alias(tid, product_id, body.alias)


@router.get("/transactions")
def list_transactions(
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "read")
    return {"items": store.list_transactions(tid)}


@router.post("/transactions", status_code=201)
def create_transaction(
    body: TransactionCreate,
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "write_transactions")
    return store.add_transaction(tid, _dump(body))


@router.post("/imports/preview")
async def preview_import_endpoint(
    file: UploadFile = File(...),
    mode: str = Form(default="append"),
    mapping: str | None = Form(default=None),
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    perm = "import_replace" if mode == "replace" else "import_append"
    tid = _resolve_tenant(x_workspace_id, authorization, perm)
    raw_bytes = await file.read()
    mapping_obj = None
    if mapping:
        try:
            mapping_obj = json.loads(mapping)
        except json.JSONDecodeError as exc:
            raise BizLensError("INVALID_MAPPING", "mapping must be valid JSON.", 400) from exc
    return store.preview_import_upload(
        tid,
        filename=file.filename or "upload.csv",
        raw_bytes=raw_bytes,
        mapping_override=mapping_obj,
        mode=mode,
    )


@router.post("/imports/{job_id}/commit")
def commit_import_endpoint(
    job_id: str,
    body: ImportCommitRequest,
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    perm = "import_replace" if body.mode == "replace" else "import_append"
    tid = _resolve_tenant(x_workspace_id, authorization, perm)
    decisions = {k: _dump(v) for k, v in body.decisions.items()}
    return store.commit_import_job(tid, job_id, mode=body.mode, decisions=decisions)


@router.get("/imports")
def list_imports_endpoint(
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "read")
    return {"items": store.list_imports(tid)}


@router.get("/imports/{job_id}/rejected.csv")
def download_rejected_csv(
    job_id: str,
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "read")
    csv_text = store.get_rejected_csv(tid, job_id)
    return Response(
        content=csv_text.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="rejected-{job_id}.csv"'},
    )


@router.post("/workspaces/import-local-v2")
def migrate_local_v2_endpoint(
    body: LocalV2MigrationPayload,
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "import_replace")
    return store.migrate_local_v2(tid, _dump(body))


@router.get("/analytics/overview")
def analytics_overview(
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "read")
    return store.analytics_overview(tid)


@router.get("/analytics/products")
def analytics_products(
    x_workspace_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    tid = _resolve_tenant(x_workspace_id, authorization, "read")
    return {"items": store.analytics_products(tid)}
