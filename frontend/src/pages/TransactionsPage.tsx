import { ChangeEvent, useEffect, useState } from 'react';
import { bizlensApi } from '../services/api';
import type { Transaction } from '../types/api';

export function TransactionsPage({ workspaceId }: { workspaceId: string }) {
  const [items, setItems] = useState<Transaction[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => {
    bizlensApi.listTransactions(workspaceId).then((r) => setItems(r.items)).catch((e) => setErr(e.message));
  };

  useEffect(() => {
    load();
  }, [workspaceId]);

  const handleLocalV2Upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr('');
    setMsg('');
    try {
      const json = JSON.parse(await file.text());
      const res = await bizlensApi.migrateLocalV2(workspaceId, json);
      setMsg(
        `Migrated ${res.migrated_products} product(s) and ${res.migrated_transactions} transaction(s) (${res.skipped_duplicates} duplicate(s) skipped).`
      );
      load();
    } catch (error) {
      setErr((error as Error).message);
    }
  };

  return (
    <div>
      {err && <div className="error-banner">{err}</div>}
      {msg && <div className="notice">{msg}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Migrate Local Prototype Data (bizlens.workspace.v2 JSON)</h3>
        <input type="file" accept=".json,application/json" onChange={handleLocalV2Upload} />
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Transactions ({items.length})</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Product</th>
              <th>Category</th>
              <th>Qty</th>
              <th>Returned</th>
              <th>Unit Price</th>
              <th>Unit Cost</th>
            </tr>
          </thead>
          <tbody>
            {items.slice(0, 100).map((t) => (
              <tr key={t.transaction_id}>
                <td>{t.date}</td>
                <td>
                  <strong>{t.product_name}</strong>
                  <div style={{ fontSize: 10, color: '#687386' }}>{t.master_product_id || t.product_id || 'Unresolved'}</div>
                </td>
                <td>{t.category}</td>
                <td>{t.quantity}</td>
                <td>{t.returned_units}</td>
                <td>₹{t.unit_price}</td>
                <td>{t.unit_cost === null ? '—' : `₹${t.unit_cost}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
