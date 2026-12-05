import { FormEvent, useEffect, useState } from 'react';
import { bizlensApi } from '../services/api';
import type { AliasConflict, Product } from '../types/api';

export function ProductsPage({ workspaceId }: { workspaceId: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [conflicts, setConflicts] = useState<AliasConflict[]>([]);
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [category, setCategory] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    bizlensApi
      .listProducts(workspaceId)
      .then((res) => {
        setProducts(res.items);
        setConflicts(res.conflicts);
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    load();
  }, [workspaceId]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');
    try {
      await bizlensApi.createProduct(workspaceId, { name, sku: sku || null, category: category || 'Uncategorised' });
      setName('');
      setSku('');
      setCategory('');
      setStatusMsg('Product added to Product Master.');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDeactivate = async (p: Product) => {
    setError('');
    try {
      await bizlensApi.deactivateProduct(workspaceId, p.id);
      setStatusMsg(`"${p.name}" deactivated (historical transactions preserved).`);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleAddAlias = async (p: Product) => {
    const alias = window.prompt(`Add alternative name / alias for "${p.name}":`);
    if (!alias) return;
    setError('');
    try {
      const res = await bizlensApi.addAlias(workspaceId, p.id, alias);
      setStatusMsg(res.ambiguous ? 'Alias added, but flagged as ambiguous across products.' : 'Alias added.');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div>
      {error && <div className="error-banner">{error}</div>}
      {statusMsg && <div className="notice">{statusMsg}</div>}
      {conflicts.length > 0 && (
        <div className="notice" style={{ background: '#fff7e8', color: '#7a4f0a' }}>
          <strong>Ambiguous aliases detected:</strong> {conflicts.map((c) => c.normalized_alias).join(', ')}
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Add Product</h3>
        <form onSubmit={handleCreate} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input className="input" placeholder="Product name *" value={name} onChange={(e) => setName(e.target.value)} required />
          <input className="input" placeholder="SKU (optional)" value={sku} onChange={(e) => setSku(e.target.value)} />
          <input className="input" placeholder="Category" value={category} onChange={(e) => setCategory(e.target.value)} />
          <button type="submit" className="btn btn-primary">Save Product</button>
        </form>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Product Master ({products.length})</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>SKU</th>
              <th>Category</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.name}</strong><div style={{ fontSize: 10, color: '#687386' }}>{p.id}</div></td>
                <td>{p.sku || '— Optional'}</td>
                <td>{p.category}</td>
                <td><span className={`pill ${p.active ? 'pill-good' : 'pill-warn'}`}>{p.active ? 'Active' : 'Inactive'}</span></td>
                <td style={{ display: 'flex', gap: 8 }}>
                  <button className="btn" onClick={() => handleAddAlias(p)}>+ Alias</button>
                  {p.active && <button className="btn btn-danger" onClick={() => handleDeactivate(p)}>Deactivate</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
