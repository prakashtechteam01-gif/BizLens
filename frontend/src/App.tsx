import { useEffect, useState } from 'react';
import { AuthPage } from './pages/AuthPage';
import { ImportsPage } from './pages/ImportsPage';
import { OverviewPage } from './pages/OverviewPage';
import { ProductsPage } from './pages/ProductsPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { bizlensApi, getStoredToken, setStoredToken } from './services/api';
import type { AuthResponse, AuthUser, WorkspaceSummary } from './types/api';

type Tab = 'overview' | 'products' | 'imports' | 'transactions';

export function App() {
  const [tab, setTab] = useState<Tab>('overview');
  const [devMode, setDevMode] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [workspaceId, setWorkspaceId] = useState('default-workspace');

  useEffect(() => {
    if (getStoredToken()) {
      bizlensApi
        .listWorkspaces()
        .then((res) => {
          if (res.items.length > 0) {
            setWorkspaces(res.items);
            setWorkspaceId(res.items[0].id);
          }
        })
        .catch(() => setStoredToken(null));
    }
  }, []);

  const handleAuthenticated = (auth: AuthResponse) => {
    setUser(auth.user);
    const list = auth.workspaces || (auth.workspace ? [auth.workspace] : []);
    setWorkspaces(list);
    if (list.length > 0) setWorkspaceId(list[0].id);
    setDevMode(false);
  };

  const handleCreateWorkspace = async () => {
    const name = window.prompt('New business workspace name:');
    if (!name) return;
    const ws = await bizlensApi.createWorkspace(name);
    setWorkspaces((prev) => [...prev, ws]);
    setWorkspaceId(ws.id);
  };

  const handleSignOut = () => {
    setStoredToken(null);
    setUser(null);
    setWorkspaces([]);
    setDevMode(false);
    setWorkspaceId('default-workspace');
  };

  if (!devMode && !getStoredToken() && !user) {
    return <AuthPage onAuthenticated={handleAuthenticated} onDevContinue={() => setDevMode(true)} />;
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-name">BizLens</div>
            <div className="brand-sub">SaaS Workspace</div>
          </div>
        </div>
        <nav className="nav">
          <button className={tab === 'overview' ? 'active' : ''} onClick={() => setTab('overview')}>Overview</button>
          <button className={tab === 'products' ? 'active' : ''} onClick={() => setTab('products')}>Product Master</button>
          <button className={tab === 'imports' ? 'active' : ''} onClick={() => setTab('imports')}>Data Imports</button>
          <button className={tab === 'transactions' ? 'active' : ''} onClick={() => setTab('transactions')}>Transactions</button>
        </nav>
      </aside>
      <main className="main">
        <header className="topbar">
          <strong>{tab.toUpperCase()}</strong>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {workspaces.length > 0 ? (
              <>
                <select
                  className="select"
                  value={workspaceId}
                  onChange={(e) => setWorkspaceId(e.target.value)}
                  aria-label="Active workspace"
                >
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name} ({ws.role})
                    </option>
                  ))}
                </select>
                <button className="btn" onClick={handleCreateWorkspace}>+ Workspace</button>
              </>
            ) : (
              <input
                className="input"
                value={workspaceId}
                onChange={(e) => setWorkspaceId(e.target.value || 'default-workspace')}
                aria-label="Workspace ID"
              />
            )}
            <button className="btn" onClick={handleSignOut}>
              {devMode ? 'Sign In' : 'Sign Out'}
            </button>
          </div>
        </header>
        <div className="content">
          {tab === 'overview' && <OverviewPage workspaceId={workspaceId} />}
          {tab === 'products' && <ProductsPage workspaceId={workspaceId} />}
          {tab === 'imports' && <ImportsPage workspaceId={workspaceId} />}
          {tab === 'transactions' && <TransactionsPage workspaceId={workspaceId} />}
        </div>
      </main>
    </div>
  );
}
