import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { usePublicConfig } from '../context/ConfigContext.tsx';
import { BrandMark, IconClose, IconMenu } from './Icons.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

const NAV_ITEMS = [
  { to: '/estimate', label: 'Estimate' },
  { to: '/quote', label: 'Request Quote' },
  { to: '/materials', label: 'Materials' },
  { to: '/track', label: 'Track Order' },
  { to: '/policies', label: 'Policies' },
];

export function PublicLayout({ children }: { children: ReactNode }) {
  const { config, loading, retrying, error, refreshConfig } = usePublicConfig();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div>
      <header className="site-header">
        <div className="container site-header-inner">
          <Link to="/" className="brand-link" onClick={() => setMenuOpen(false)}>
            <BrandMark size={34} />
            <span>{config.business.businessName}</span>
          </Link>

          <nav className="nav-desktop" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="header-actions">
            <ThemeToggle />
            <button
              type="button"
              id="mobile-menu-toggle"
              className="mobile-menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-controls="mobile-nav-drawer"
            >
              {menuOpen ? <IconClose size={17} /> : <IconMenu size={17} />}
              <span>{menuOpen ? 'Close' : 'Menu'}</span>
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav id="mobile-nav-drawer" className="nav-mobile-drawer" aria-label="Mobile navigation">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        )}
      </header>

      <main className="page-main">
        <div className="container">
          {!loading && Boolean(error) && (
            <div
              id="config-unavailable-banner"
              role="alert"
              className="callout callout-warn row-between"
              style={{ marginBottom: '18px', gap: '12px', flexWrap: 'wrap' }}
            >
              <div className="small">
                <strong>Offline / default rates shown:</strong> We couldn&apos;t reach the live pricing &amp; availability service ({error}). Live uploads and stock checks may be unavailable until connection returns.
              </div>
              <button
                type="button"
                id="config-retry-btn"
                className="btn btn-secondary btn-sm"
                onClick={() => void refreshConfig()}
                disabled={retrying}
              >
                {retrying ? 'Retrying...' : 'Retry Connection'}
              </button>
            </div>
          )}
          {children}
        </div>
      </main>

      <footer className="site-footer">
        <div className="container footer-grid">
          <div className="stack-sm">
            <div className="brand-link">
              <BrandMark size={30} />
              <span>{config.business.businessName}</span>
            </div>
            <p className="small muted">{config.business.publicPickupArea} — Local pickup only (no shipping).</p>
            <p className="xsmall soft">
              Interac e-Transfer deposits · Pricing v{config.pricing.versionNumber} · Prices in CAD
            </p>
          </div>
          <div>
            <h4>Quick Links</h4>
            <div className="footer-links">
              <Link to="/estimate">Instant Estimate Calculator</Link>
              <Link to="/quote">Request a Quote</Link>
              <Link to="/materials">Materials &amp; Rates</Link>
              <Link to="/track">Track Existing Order</Link>
            </div>
          </div>
          <div>
            <h4>Policies &amp; Contact</h4>
            <div className="footer-links">
              <Link to="/policies">Deposits, Refunds &amp; Terms</Link>
              {config.business.contactEmail && (
                <a href={`mailto:${config.business.contactEmail}`}>{config.business.contactEmail}</a>
              )}
              <Link to="/admin">Owner Admin</Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
