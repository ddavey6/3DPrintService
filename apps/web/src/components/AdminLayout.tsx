import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api, type AdminUser } from '../api/client.ts';
import { usePublicConfig } from '../context/ConfigContext.tsx';
import {
  BrandMark,
  IconBell,
  IconCatalogue,
  IconChart,
  IconHome,
  IconMore,
  IconOrders,
  IconPrinter,
  IconQuotes,
  IconReceipt,
  IconSettings,
  IconSpool,
  IconTag,
} from './Icons.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

type NavEntry = {
  to: string;
  label: string;
  end: boolean;
  Icon: ComponentType<{ size?: number }>;
};

const ADMIN_DESKTOP_NAV: NavEntry[] = [
  { to: '/admin', label: 'Dashboard', end: true, Icon: IconHome },
  { to: '/admin/quotes', label: 'Quotes', end: false, Icon: IconQuotes },
  { to: '/admin/orders', label: 'Orders', end: false, Icon: IconOrders },
  { to: '/admin/inventory', label: 'Inventory', end: false, Icon: IconSpool },
  { to: '/admin/catalogue', label: 'Catalogue', end: false, Icon: IconCatalogue },
  { to: '/admin/pricing', label: 'Pricing', end: false, Icon: IconTag },
  { to: '/admin/printers', label: 'Printers', end: false, Icon: IconPrinter },
  { to: '/admin/expenses', label: 'Expenses', end: false, Icon: IconReceipt },
  { to: '/admin/reports', label: 'Reports', end: false, Icon: IconChart },
  { to: '/admin/notifications', label: 'Notifications', end: false, Icon: IconBell },
  { to: '/admin/settings', label: 'Settings', end: false, Icon: IconSettings },
];

const ADMIN_MOBILE_PRIMARY: NavEntry[] = [
  { to: '/admin', label: 'Home', end: true, Icon: IconHome },
  { to: '/admin/quotes', label: 'Quotes', end: false, Icon: IconQuotes },
  { to: '/admin/orders', label: 'Orders', end: false, Icon: IconOrders },
  { to: '/admin/inventory', label: 'Inventory', end: false, Icon: IconSpool },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const { config } = usePublicConfig();
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);

  const isMoreRouteActive = [
    '/admin/catalogue',
    '/admin/pricing',
    '/admin/printers',
    '/admin/expenses',
    '/admin/reports',
    '/admin/notifications',
    '/admin/settings',
  ].some((p) => location.pathname.startsWith(p));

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
            <BrandMark size={34} />
            <span>Admin</span>
          </Link>
          <p className="xsmall soft">{config.business.businessName}</p>
        </div>

        <nav className="admin-nav-list" aria-label="Admin navigation">
          {ADMIN_DESKTOP_NAV.map(({ to, label, end, Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              <Icon size={17} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="stack-sm" style={{ marginTop: 'auto' }}>
          <div className="xsmall muted">{user.email}</div>
          <div className="row" style={{ gap: '8px' }}>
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
          <BrandMark size={30} />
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
        {ADMIN_MOBILE_PRIMARY.map(({ to, label, end, Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => `admin-bottom-link${isActive ? ' active' : ''}`}
          >
            <Icon size={19} />
            <span>{label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`admin-bottom-btn${isMoreRouteActive || moreOpen ? ' active' : ''}`}
          onClick={() => setMoreOpen(true)}
          aria-expanded={moreOpen}
        >
          <IconMore size={19} />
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
              <Link to="/admin/pricing" className="btn btn-secondary">
                <IconTag size={17} />
                Pricing Rules
              </Link>
              <Link to="/admin/catalogue" className="btn btn-secondary">
                <IconCatalogue size={17} />
                Filament Catalogue
              </Link>
              <Link to="/admin/printers" className="btn btn-secondary">
                <IconPrinter size={17} />
                Printers
              </Link>
              <Link to="/admin/expenses" className="btn btn-secondary">
                <IconReceipt size={17} />
                Expenses &amp; Labour
              </Link>
              <Link to="/admin/reports" className="btn btn-secondary">
                <IconChart size={17} />
                Reports &amp; Tax
              </Link>
              <Link to="/admin/notifications" className="btn btn-secondary">
                <IconBell size={17} />
                Notifications
              </Link>
              <Link to="/admin/settings" className="btn btn-secondary">
                <IconSettings size={17} />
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
