import type {
  AliasConflict,
  AuthResponse,
  ImportHistoryItem,
  ImportPreviewResponse,
  OverviewResponse,
  Product,
  ProductAggregate,
  Transaction,
  WorkspaceSummary,
} from '../types/api';

const TOKEN_KEY = 'bizlens.auth.token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, workspaceId: string | null, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (workspaceId) headers.set('X-Workspace-Id', workspaceId);
  const token = getStoredToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(init.body instanceof FormData) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.error?.message) message = err.error.message;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const bizlensApi = {
  register: (body: { email: string; password: string; display_name?: string; workspace_name?: string }) =>
    request<AuthResponse>('/api/v1/auth/register', null, { method: 'POST', body: JSON.stringify(body) }),
  login: (body: { email: string; password: string }) =>
    request<AuthResponse>('/api/v1/auth/login', null, { method: 'POST', body: JSON.stringify(body) }),
  listWorkspaces: () => request<{ items: WorkspaceSummary[] }>('/api/v1/workspaces', null),
  createWorkspace: (name: string) =>
    request<WorkspaceSummary>('/api/v1/workspaces', null, { method: 'POST', body: JSON.stringify({ name }) }),

  getOverview: (ws: string) => request<OverviewResponse>('/api/v1/analytics/overview', ws),
  getProductAnalytics: (ws: string) => request<{ items: ProductAggregate[] }>('/api/v1/analytics/products', ws),

  listProducts: (ws: string, status = 'all', q = '') =>
    request<{ items: Product[]; conflicts: AliasConflict[] }>(
      `/api/v1/products?status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}`,
      ws
    ),
  createProduct: (ws: string, body: { name: string; sku?: string | null; category?: string; unit_of_measure?: string }) =>
    request<Product>('/api/v1/products', ws, { method: 'POST', body: JSON.stringify(body) }),
  deactivateProduct: (ws: string, id: string) =>
    request<Product>(`/api/v1/products/${encodeURIComponent(id)}/deactivate`, ws, { method: 'POST' }),
  addAlias: (ws: string, productId: string, alias: string) =>
    request<{ ambiguous: boolean }>(`/api/v1/products/${encodeURIComponent(productId)}/aliases`, ws, {
      method: 'POST',
      body: JSON.stringify({ alias }),
    }),

  listTransactions: (ws: string) => request<{ items: Transaction[] }>('/api/v1/transactions', ws),
  createTransaction: (ws: string, body: Record<string, unknown>) =>
    request<Transaction>('/api/v1/transactions', ws, { method: 'POST', body: JSON.stringify(body) }),

  previewImport: (ws: string, file: File, mode: 'append' | 'replace' = 'append') => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', mode);
    return request<ImportPreviewResponse>('/api/v1/imports/preview', ws, { method: 'POST', body: fd });
  },
  commitImport: (
    ws: string,
    jobId: string,
    mode: 'append' | 'replace',
    decisions: Record<string, { type: 'link' | 'create' | 'unresolved'; product_id?: string }>
  ) =>
    request<{ status: string; reconciliation_summary: { linked: number; created: number; unresolved: number } }>(
      `/api/v1/imports/${encodeURIComponent(jobId)}/commit`,
      ws,
      { method: 'POST', body: JSON.stringify({ mode, decisions }) }
    ),
  listImports: (ws: string) => request<{ items: ImportHistoryItem[] }>('/api/v1/imports', ws),
  rejectedCsvUrl: (jobId: string) => `/api/v1/imports/${encodeURIComponent(jobId)}/rejected.csv`,

  migrateLocalV2: (ws: string, workspaceJson: unknown) =>
    request<{ migrated_products: number; migrated_transactions: number; skipped_duplicates: number }>(
      '/api/v1/workspaces/import-local-v2',
      ws,
      { method: 'POST', body: JSON.stringify(workspaceJson) }
    ),
};
