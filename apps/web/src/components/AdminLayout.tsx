import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { api, type AdminUser } from '../api/client.ts';
import { usePublicConfig } from '../context/ConfigContext.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

const ADMIN_NAV = [
  { to: '/admin', label: 'Dashboard', shortLabel: 'Home', end: true },
  { to: '/admin/quotes', label: 'Quotes', shortLabel: 'Quotes', end: false },
  { to: '/admin/pricing', label: 'Pricing', shortLabel: 'Pricing', end: false },
  { to: '/admin/printers', label: 'Printers', shortLabel: 'Printers', end: false },
  { to: '/admin/settings', label: 'Settings', shortLabel: 'Settings', end: false },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const { config } = usePublicConfig();
  const navigate = useNavigate();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .adminMe()
      .then((res) => {
        if (active) {
          setUser(res.user);
          setChecking(false);
        }
      })
      .catch(() => {
        if (active) {
          navigate('/admin/login', { replace: true });
        }
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleLogout = async () => {
    try {
      await api.adminLogout();
    } finally {
      navigate('/admin/login', { replace: true });
    }
  };

  if (checking || !user) {
    return (
      <div className="auth-page">
        <p className="muted">Checking owner session...</p>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar" aria-label="Admin sidebar">
        <div className="stack-sm">
          <Link to="/" className="brand-link">
            <span className="brand-mark" aria-hidden="true">CV</span>
            <span>Admin</span>
          </Link>
          <p className="xsmall soft">{config.business.businessName}</p>
        </div>

        <nav className="admin-nav-list" aria-label="Admin navigation">
          {ADMIN_NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="stack-sm" style={{ marginTop: 'auto' }}>
          <div className="xsmall muted">{user.email}</div>
          <div className="row">
            <ThemeToggle />
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout} style={{ flex: 1 }}>
              Sign Out
            </button>
          </div>
          <Link to="/" className="xsmall soft">
            View Public Site
          </Link>
        </div>
      </aside>

      <header className="admin-topbar">
        <Link to="/admin" className="brand-link">
          <span className="brand-mark" aria-hidden="true">CV</span>
          <span>Admin</span>
        </Link>
        <div className="row" style={{ gap: '8px' }}>
          <ThemeToggle />
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
            Sign Out
          </button>
        </div>
      </header>

      <main className="admin-content">{children}</main>

      <nav className="admin-bottom-nav" aria-label="Admin mobile navigation">
        {ADMIN_NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `admin-bottom-link${isActive ? ' active' : ''}`}
          >
            <span>{item.shortLabel}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
