import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.ts';
import { BrandMark } from '../../components/Icons.tsx';
import { ThemeToggle } from '../../components/ThemeToggle.tsx';
import { usePublicConfig } from '../../context/ConfigContext.tsx';

export function AdminLoginPage() {
  const { config } = usePublicConfig();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.adminLogin(email, password);
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="panel panel-lg auth-card stack">
        <div className="row-between">
          <Link to="/" className="brand-link">
            <BrandMark size={34} />
            <span>{config.business.businessName}</span>
          </Link>
          <ThemeToggle />
        </div>

        <div className="stack-sm">
          <h1>Owner Sign In</h1>
          <p className="small muted">Manage quotes, pricing rules, printers, and store settings.</p>
        </div>

        <form className="stack" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="admin-email">Email</label>
            <input
              id="admin-email"
              className="input"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="admin-password">Password</label>
            <input
              id="admin-password"
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <div id="admin-login-error" className="callout callout-danger small">
              {error}
            </div>
          )}

          <button id="admin-login-btn" type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Signing In...' : 'Sign In'}
          </button>
        </form>

        <p className="xsmall soft">
          Protected with PBKDF2-SHA256 hashing, HttpOnly cookies, and rate limiting.{' '}
          <Link to="/">Back to site</Link>
        </p>
      </div>
    </div>
  );
}
