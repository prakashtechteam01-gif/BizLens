import { useEffect, useState } from 'react';
import { bizlensApi } from '../services/api';
import type { OverviewResponse } from '../types/api';

const money = (v: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

export function OverviewPage({ workspaceId }: { workspaceId: string }) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    bizlensApi.getOverview(workspaceId).then(setData).catch((e) => setError(e.message));
  }, [workspaceId]);

  if (error) return <div className="error-banner">{error}</div>;
  if (!data) return <div className="notice">Loading workspace analytics…</div>;

  const { totals, top_products } = data;

  return (
    <div>
      <div className="kpis">
        <div className="card">
          <div className="kpi-label">Net Revenue</div>
          <div className="kpi-value">{money(totals.revenue)}</div>
          <div className="kpi-label">{totals.records} transactions</div>
        </div>
        <div className="card">
          <div className="kpi-label">Gross Profit</div>
          <div className="kpi-value">{totals.profit === null ? 'Not available' : money(totals.profit)}</div>
          <div className="kpi-label">{totals.margin === null ? 'Add unit cost' : `${totals.margin.toFixed(1)}% margin`}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Net Units Sold</div>
          <div className="kpi-value">{totals.units}</div>
          <div className="kpi-label">{totals.returns} returned</div>
        </div>
        <div className="card">
          <div className="kpi-label">Products Analysed</div>
          <div className="kpi-value">{totals.products}</div>
          <div className="kpi-label">{totals.unresolvedRecords} unresolved rows</div>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Top Products</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Net Units</th>
              <th>Revenue</th>
              <th>Gross Profit</th>
              <th>Margin</th>
            </tr>
          </thead>
          <tbody>
            {top_products.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: 'center', color: '#687386' }}>No transactions yet. Upload a CSV/XLSX in Data Imports.</td></tr>
            ) : (
              top_products.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.key}</strong>{' '}
                    {!p.isMasterLinked && <span className="pill pill-warn">Unresolved</span>}
                  </td>
                  <td>{p.net}</td>
                  <td><strong>{money(p.revenue)}</strong></td>
                  <td>{p.hasProfit && p.profit !== null ? money(p.profit) : 'Not available'}</td>
                  <td>{p.margin === null ? '—' : `${p.margin.toFixed(1)}%`}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
