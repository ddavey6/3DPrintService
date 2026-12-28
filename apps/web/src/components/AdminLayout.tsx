import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api, type AdminUser } from '../api/client.ts';
import { usePublicConfig } from '../context/ConfigContext.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

const ADMIN_DESKTOP_NAV = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/quotes', label: 'Quotes', end: false },
  { to: '/admin/inventory', label: 'Inventory', end: false },
  { to: '/admin/catalogue', label: 'Catalogue', end: false },
  { to: '/admin/pricing', label: 'Pricing', end: false },
  { to: '/admin/printers', label: 'Printers', end: false },
  { to: '/admin/settings', label: 'Settings', end: false },
];

const ADMIN_MOBILE_PRIMARY = [
  { to: '/admin', label: 'Home', end: true },
  { to: '/admin/quotes', label: 'Quotes', end: false },
  { to: '/admin/inventory', label: 'Inventory', end: false },
  { to: '/admin/pricing', label: 'Pricing', end: false },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const { config } = usePublicConfig();
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);

  const isMoreRouteActive = ['/admin/catalogue', '/admin/printers', '/admin/settings'].some((p) =>
    location.pathname.startsWith(p),
  );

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

  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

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
          {ADMIN_DESKTOP_NAV.map((item) => (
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
        {ADMIN_MOBILE_PRIMARY.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `admin-bottom-link${isActive ? ' active' : ''}`}
          >
            <span>{item.label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`admin-bottom-btn${isMoreRouteActive || moreOpen ? ' active' : ''}`}
          onClick={() => setMoreOpen(true)}
          aria-expanded={moreOpen}
        >
          <span>More</span>
        </button>
      </nav>

      {moreOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="More admin navigation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreOpen(false);
          }}
        >
          <div className="modal-sheet stack">
            <div className="row-between">
              <h3>More</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMoreOpen(false)}>
                Close
              </button>
            </div>
            <div className="bottom-sheet-nav">
              <Link to="/admin/catalogue" className="btn btn-secondary">
                Filament Catalogue
              </Link>
              <Link to="/admin/printers" className="btn btn-secondary">
                Printers
              </Link>
              <Link to="/admin/settings" className="btn btn-secondary">
                Business Settings
              </Link>
              <Link to="/" className="btn btn-ghost">
                View Public Website
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
