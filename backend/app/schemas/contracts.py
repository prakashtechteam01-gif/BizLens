from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=8)
    display_name: str = ""
    workspace_name: str = ""


class LoginRequest(BaseModel):
    email: str
    password: str


class WorkspaceCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    business_type: str | None = None


class MemberAddRequest(BaseModel):
    email: str
    role: Literal["owner", "admin", "analyst", "viewer"]


class ProductCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sku: str | None = Field(default=None, max_length=60)
    category: str | None = Field(default="Uncategorised", max_length=60)
    unit_of_measure: str = Field(default="unit", max_length=30)


class ProductUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    sku: str | None = Field(default=None, max_length=60)
    category: str | None = Field(default=None, max_length=60)
    unit_of_measure: str | None = Field(default=None, max_length=30)
    active: bool | None = None


class AliasCreate(BaseModel):
    alias: str = Field(min_length=1, max_length=100)


class TransactionCreate(BaseModel):
    transaction_id: str | None = Field(default=None, max_length=120)
    date: str
    product_id: str | None = Field(default="", max_length=60)
    master_product_id: str | None = Field(default=None, max_length=60)
    product_name: str = Field(min_length=1, max_length=100)
    category: str | None = Field(default="Uncategorised", max_length=60)
    region: str | None = Field(default="Unspecified", max_length=80)
    quantity: float = Field(gt=0)
    returned_units: float = Field(default=0, ge=0)
    unit_price: float = Field(ge=0)
    unit_cost: float | None = Field(default=None, ge=0)


class ReconciliationDecision(BaseModel):
    type: Literal["link", "create", "unresolved"]
    product_id: str | None = None
    add_alias: bool = False


class ImportCommitRequest(BaseModel):
    mode: Literal["append", "replace"] = "append"
    decisions: dict[str, ReconciliationDecision] = Field(default_factory=dict)


class LocalV2MigrationPayload(BaseModel):
    schemaVersion: Literal[2]
    transactions: list[dict[str, Any]] = Field(default_factory=list)
    products: list[dict[str, Any]] = Field(default_factory=list)
    aliases: list[dict[str, Any]] = Field(default_factory=list)
    importHistory: list[dict[str, Any]] = Field(default_factory=list)
