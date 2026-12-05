import { ChangeEvent, useEffect, useState } from 'react';
import { bizlensApi } from '../services/api';
import type { ImportHistoryItem, ImportPreviewResponse, Product } from '../types/api';

export function ImportsPage({ workspaceId }: { workspaceId: string }) {
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<ImportHistoryItem[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadContext = () => {
    bizlensApi.listProducts(workspaceId, 'active').then((r) => setProducts(r.items)).catch(() => {});
    bizlensApi.listImports(workspaceId).then((r) => setHistory(r.items)).catch(() => {});
  };

  useEffect(() => {
    loadContext();
  }, [workspaceId]);

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMessage('');
    try {
      const res = await bizlensApi.previewImport(workspaceId, file, mode);
      const defaults: Record<string, string> = {};
      for (const g of res.reconciliation_groups) {
        defaults[g.key] = g.status === 'matched' && g.suggestedProductId ? `link:${g.suggestedProductId}` : 'unresolved';
      }
      setDecisions(defaults);
      setPreview(res);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCommit = async () => {
    if (!preview) return;
    setError('');
    try {
      const parsed: Record<string, { type: 'link' | 'create' | 'unresolved'; product_id?: string }> = {};
      for (const g of preview.reconciliation_groups) {
        const val = decisions[g.key] || 'unresolved';
        if (val.startsWith('link:')) parsed[g.key] = { type: 'link', product_id: val.slice(5) };
        else if (val === 'create') parsed[g.key] = { type: 'create' };
        else parsed[g.key] = { type: 'unresolved' };
      }
      const res = await bizlensApi.commitImport(workspaceId, preview.job_id, mode, parsed);
      setMessage(
        `Committed: ${res.reconciliation_summary.linked} linked, ${res.reconciliation_summary.created} created, ${res.reconciliation_summary.unresolved} unresolved.`
      );
      setPreview(null);
      loadContext();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div>
      {error && <div className="error-banner">{error}</div>}
      {message && <div className="notice">{message}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Upload CSV or Excel (.xlsx)</h3>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <select className="select" value={mode} onChange={(e) => setMode(e.target.value as 'append' | 'replace')}>
            <option value="append">Append to workspace</option>
            <option value="replace">Replace existing data</option>
          </select>
          <input type="file" accept=".csv,.xlsx" onChange={handleFile} />
        </div>
      </div>

      {preview && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Import Review ({preview.source_type.toUpperCase()})</h3>
          <div className="notice">
            <strong>{preview.counts.accepted_rows} ready</strong> · {preview.counts.rejected_rows} rejected ·{' '}
            {preview.counts.duplicate_rows} duplicates · {preview.counts.total_rows} total rows
          </div>

          {preview.reconciliation_groups.length > 0 && (
            <table className="data-table" style={{ marginBottom: 14 }}>
              <thead>
                <tr>
                  <th>Incoming Product</th>
                  <th>Match Status</th>
                  <th>Resolution</th>
                </tr>
              </thead>
              <tbody>
                {preview.reconciliation_groups.map((g) => (
                  <tr key={g.key}>
                    <td><strong>{g.product_name}</strong> <span style={{ color: '#687386' }}>({g.count} rows)</span></td>
                    <td><span className={`pill ${g.status === 'matched' ? 'pill-good' : 'pill-warn'}`}>{g.status}</span></td>
                    <td>
                      <select
                        className="select"
                        value={decisions[g.key] || 'unresolved'}
                        onChange={(e) => setDecisions((prev) => ({ ...prev, [g.key]: e.target.value }))}
                      >
                        {products.map((p) => (
                          <option key={p.id} value={`link:${p.id}`}>
                            Link: {p.name} {p.sku ? `(${p.sku})` : ''}
                          </option>
                        ))}
                        <option value="create">+ Create new product in Product Master</option>
                        <option value="unresolved">Leave unresolved</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn-primary" disabled={preview.counts.accepted_rows === 0} onClick={handleCommit}>
              Commit {preview.counts.accepted_rows} Accepted Rows
            </button>
            {preview.counts.rejected_rows > 0 && (
              <a className="btn" href={bizlensApi.rejectedCsvUrl(preview.job_id)} download>
                Download Rejected Rows CSV
              </a>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Import History ({history.length})</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>File</th>
              <th>Mode</th>
              <th>Rows</th>
              <th>Reconciliation</th>
            </tr>
          </thead>
          <tbody>
            {history.length === 0 ? (
              <tr><td colSpan={4} style={{ textAlign: 'center', color: '#687386' }}>No committed imports yet.</td></tr>
            ) : (
              history.map((h) => (
                <tr key={h.id}>
                  <td><strong>{h.filename}</strong> ({h.source_type.toUpperCase()})</td>
                  <td>{h.mode}</td>
                  <td>{h.counts.accepted_rows} imported / {h.counts.total_rows} total</td>
                  <td>{h.reconciliation_summary.linked} linked · {h.reconciliation_summary.created} new · {h.reconciliation_summary.unresolved} unresolved</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
