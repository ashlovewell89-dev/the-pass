import React, { useState } from 'react';
import { supabase } from '../lib/supabase';

export function AuthGate() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    setLoading(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        setMsg('Account created. If email confirmation is on, check your inbox—or sign in now.');
      }
    } catch (e: any) {
      setErr(e?.message || 'Auth failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div className="nb-card" style={{ width: '100%', maxWidth: 420, padding: 24 }}>
        <div className="tape-tag" style={{ marginBottom: 10 }}>KITCHEN OS // AUTH</div>
        <h1 style={{ margin: '0 0 6px', fontSize: 30 }}>THE PASS</h1>
        <p style={{ margin: '0 0 18px', fontSize: 12, color: 'var(--muted)' }}>
          Sign in with your household account (you &amp; Lauren).
        </p>

        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <button
            type="button"
            className={`nb-btn ${mode === 'signin' ? 'primary' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setMode('signin')}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`nb-btn ${mode === 'signup' ? 'primary' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setMode('signup')}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ fontSize: 11, fontWeight: 700 }}>
            EMAIL
            <input
              className="nb-input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>
          <label style={{ fontSize: 11, fontWeight: 700 }}>
            PASSWORD
            <input
              className="nb-input"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </label>
          <button className="nb-btn tape" type="submit" disabled={loading}>
            {loading ? 'WORKING...' : mode === 'signin' ? 'ENTER THE PASS' : 'SIGN UP'}
          </button>
        </form>

        {msg && (
          <div style={{ marginTop: 12, padding: 10, border: '1.5px solid #181816', background: '#DCE8DE', fontSize: 12 }}>
            {msg}
          </div>
        )}
        {err && (
          <div style={{ marginTop: 12, padding: 10, border: '1.5px solid #181816', background: '#C83E2B', color: '#fff', fontSize: 12 }}>
            {err}
          </div>
        )}
      </div>
    </div>
  );
}
