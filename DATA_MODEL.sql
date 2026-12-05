-- BizLens proposed PostgreSQL schema for the future multi-tenant SaaS.
-- This is a production-oriented starting point, not a migration for the local prototype.
-- Apply in a disposable database first; review policies and indexes with the backend team.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  business_type TEXT,
  base_currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (base_currency ~ '^[A-Z]{3}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  display_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email));

CREATE TABLE tenant_memberships (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','analyst','viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX tenant_memberships_user_idx ON tenant_memberships (user_id, tenant_id);

CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku TEXT CHECK (sku IS NULL OR length(trim(sku)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  category TEXT,
  unit_of_measure TEXT NOT NULL DEFAULT 'unit',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Composite key is referenced by sales_transactions and product_aliases to prevent cross-tenant links.
  CONSTRAINT products_tenant_id_id_uq UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX products_tenant_sku_ci_uq
  ON products (tenant_id, lower(trim(sku)))
  WHERE sku IS NOT NULL AND length(trim(sku)) > 0;

CREATE TABLE product_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  alias TEXT NOT NULL CHECK (length(trim(alias)) > 0 AND length(trim(alias)) <= 100),
  normalized_alias TEXT GENERATED ALWAYS AS (lower(regexp_replace(trim(alias), '\s+', ' ', 'g'))) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT aliases_product_same_tenant_fk
    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT aliases_unique_per_product_uq
    UNIQUE (tenant_id, product_id, normalized_alias)
);
-- Non-unique index allows detecting cross-product ambiguous aliases for manual review.
CREATE INDEX product_aliases_tenant_norm_idx ON product_aliases (tenant_id, normalized_alias);

CREATE TABLE import_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  original_filename TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'csv' CHECK (source_type IN ('csv','xlsx')),
  worksheet_name TEXT,
  import_mode TEXT NOT NULL DEFAULT 'append' CHECK (import_mode IN ('append','replace')),
  storage_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('uploaded','validating','preview_ready','committed','failed')),
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  accepted_rows INTEGER NOT NULL DEFAULT 0 CHECK (accepted_rows >= 0),
  rejected_rows INTEGER NOT NULL DEFAULT 0 CHECK (rejected_rows >= 0),
  duplicate_rows INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_rows >= 0),
  column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  reconciliation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_summary JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT import_jobs_tenant_id_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT import_jobs_row_counts_ck CHECK (accepted_rows + rejected_rows + duplicate_rows <= total_rows)
);

CREATE TABLE sales_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  external_transaction_id TEXT,
  transaction_date DATE NOT NULL,
  -- Canonical products.id (maps to master_product_id in local prototype); NULL = unresolved.
  product_id UUID,
  product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
  sku_snapshot TEXT,
  category_snapshot TEXT,
  region TEXT,
  channel TEXT,
  quantity NUMERIC(16,3) NOT NULL CHECK (quantity > 0),
  returned_quantity NUMERIC(16,3) NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0 AND returned_quantity <= quantity),
  unit_price NUMERIC(16,4) NOT NULL CHECK (unit_price >= 0),
  unit_cost NUMERIC(16,4) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  discount_amount NUMERIC(16,4) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_amount NUMERIC(16,4) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  shipping_amount NUMERIC(16,4) NOT NULL DEFAULT 0 CHECK (shipping_amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  source_import_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sales_product_same_tenant_fk
    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT sales_import_same_tenant_fk
    FOREIGN KEY (tenant_id, source_import_id) REFERENCES import_jobs(tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX sales_tenant_date_idx ON sales_transactions (tenant_id, transaction_date);
CREATE INDEX sales_tenant_product_idx ON sales_transactions (tenant_id, product_id);
CREATE INDEX sales_tenant_region_idx ON sales_transactions (tenant_id, region);
CREATE UNIQUE INDEX sales_external_id_per_tenant_uq
  ON sales_transactions (tenant_id, external_transaction_id)
  WHERE external_transaction_id IS NOT NULL AND length(trim(external_transaction_id)) > 0;

CREATE TABLE audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  entity_type TEXT,
  entity_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant_created_idx ON audit_events (tenant_id, created_at DESC);

-- Tenant isolation baseline.
-- The trusted backend MUST set app.tenant_id and app.user_id transaction-locally
-- after authentication/authorization. Never accept these values from an untrusted client.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
ALTER TABLE product_aliases FORCE ROW LEVEL SECURITY;
ALTER TABLE import_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE sales_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;

CREATE POLICY tenants_member_access ON tenants
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM tenant_memberships tm
      WHERE tm.tenant_id = tenants.id
        AND tm.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    ));

CREATE POLICY memberships_current_user ON tenant_memberships
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY products_tenant_access ON products
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM tenant_memberships tm
      WHERE tm.tenant_id = products.tenant_id
        AND tm.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

CREATE POLICY product_aliases_tenant_access ON product_aliases
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM tenant_memberships tm
      WHERE tm.tenant_id = product_aliases.tenant_id
        AND tm.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

CREATE POLICY imports_tenant_access ON import_jobs
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM tenant_memberships tm
      WHERE tm.tenant_id = import_jobs.tenant_id
        AND tm.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

CREATE POLICY sales_tenant_access ON sales_transactions
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM tenant_memberships tm
      WHERE tm.tenant_id = sales_transactions.tenant_id
        AND tm.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

CREATE POLICY audit_tenant_access ON audit_events
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM tenant_memberships tm
      WHERE tm.tenant_id = audit_events.tenant_id
        AND tm.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

-- Note: These policies establish tenant scoping, not role-level write permissions.
-- The API must additionally enforce owner/admin/analyst/viewer capabilities.
-- Use a non-owner application DB role; superusers and BYPASSRLS roles bypass RLS.

-- Tenant bootstrap note:
-- Initial tenant creation and first-owner membership must be performed by a trusted
-- backend bootstrap transaction or tightly scoped SECURITY DEFINER routine. A normal
-- tenant-scoped app session cannot satisfy tenants_member_access before its first
-- membership exists. Do not expose a general-purpose RLS bypass to browser clients.
