export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  business_type?: string | null;
  base_currency: string;
  role: 'owner' | 'admin' | 'analyst' | 'viewer';
}

export interface AuthResponse {
  user: AuthUser;
  workspace?: WorkspaceSummary;
  workspaces?: WorkspaceSummary[];
  access_token: string;
  token_type: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string | null;
  category: string;
  unit_of_measure: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AliasConflict {
  normalized_alias: string;
  product_ids: string[];
}

export interface Transaction {
  transaction_id: string;
  date: string;
  product_id: string;
  master_product_id?: string;
  product_name: string;
  category: string;
  region: string;
  quantity: number;
  returned_units: number;
  unit_price: number;
  unit_cost: number | null;
}

export interface ProductAggregate {
  id: string;
  key: string;
  masterProductId: string | null;
  masterCategory: string | null;
  isMasterLinked: boolean;
  quantity: number;
  returned: number;
  net: number;
  revenue: number;
  cost: number;
  profit: number | null;
  margin: number | null;
  returnRate: number;
  hasProfit: boolean;
  records: number;
}

export interface OverviewResponse {
  totals: {
    revenue: number;
    cost: number;
    profit: number | null;
    units: number;
    qty: number;
    returns: number;
    margin: number | null;
    products: number;
    records: number;
    unresolvedRecords: number;
  };
  top_products: ProductAggregate[];
}

export interface ReconciliationGroup {
  key: string;
  sku: string | null;
  product_name: string;
  category: string;
  count: number;
  status: 'matched' | 'review' | 'ambiguous' | 'unmatched';
  matchedBy: string | null;
  candidates: Product[];
  suggestedProductId: string | null;
}

export interface ImportPreviewResponse {
  job_id: string;
  source_type: 'csv' | 'xlsx';
  worksheet_name: string | null;
  headers: string[];
  suggested_mapping: Record<string, string>;
  counts: {
    total_rows: number;
    accepted_rows: number;
    rejected_rows: number;
    duplicate_rows: number;
  };
  rejected_sample: Array<{ sourceRow: number; errors: string[]; values: Record<string, string> }>;
  reconciliation_groups: ReconciliationGroup[];
}

export interface ImportHistoryItem {
  id: string;
  filename: string;
  source_type: 'csv' | 'xlsx';
  worksheet_name: string | null;
  mode: 'append' | 'replace';
  counts: {
    total_rows: number;
    accepted_rows: number;
    rejected_rows: number;
    duplicate_rows: number;
  };
  reconciliation_summary: { linked: number; created: number; unresolved: number };
  created_at: string;
  completed_at: string;
}
