import { FormEvent, useState } from 'react';
import { bizlensApi, setStoredToken } from '../services/api';
import type { AuthResponse } from '../types/api';

interface AuthPageProps {
  onAuthenticated: (auth: AuthResponse) => void;
  onDevContinue: () => void;
}

export function AuthPage({ onAuthenticated, onDevContinue }: AuthPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res =
        mode === 'register'
          ? await bizlensApi.register({
              email,
              password,
              display_name: displayName,
              workspace_name: workspaceName,
            })
          : await bizlensApi.login({ email, password });
      setStoredToken(res.access_token);
      onAuthenticated(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20 }}>
      <div className="card" style={{ width: 'min(430px, 100%)', padding: 26 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
          <div className="brand-mark">B</div>
          <div>
            <h2 style={{ margin: 0 }}>BizLens</h2>
            <div style={{ fontSize: 11, color: '#687386' }}>Business Intelligence SaaS</div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <button
            type="button"
            className={`btn ${mode === 'login' ? 'btn-primary' : ''}`}
            style={{ flex: 1 }}
            onClick={() => { setMode('login'); setError(''); }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`btn ${mode === 'register' ? 'btn-primary' : ''}`}
            style={{ flex: 1 }}
            onClick={() => { setMode('register'); setError(''); }}
          >
            Create Account
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 10 }}>
          {mode === 'register' && (
            <>
              <input
                className="input"
                placeholder="Your name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
              <input
                className="input"
                placeholder="Business / Workspace name"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
              />
            </>
          )}
          <input
            className="input"
            type="email"
            placeholder="Work email *"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            className="input"
            type="password"
            placeholder="Password (min 8 chars) *"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign In' : 'Create Account & Workspace'}
          </button>
        </form>

        <div style={{ marginTop: 14, textAlign: 'center' }}>
          <button type="button" className="btn" style={{ width: '100%' }} onClick={onDevContinue}>
            Continue in Local Dev Mode (No Auth)
          </button>
        </div>
      </div>
    </div>
  );
}
