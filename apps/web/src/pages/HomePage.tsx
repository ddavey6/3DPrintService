import { FilamentComparison } from '../components/FilamentComparison.tsx';
import { formatCad } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import {
  IconClock,
  IconExternal,
  IconMapPin,
  IconShield,
  IconSpark,
} from '../components/Icons.tsx';
import { usePublicConfig } from '../context/ConfigContext.tsx';

const MATERIAL_ACCENT_DOTS = ['#0d8a82', '#0284c7', '#ea6337', '#059669', '#38bdf8', '#d97706'];

export function HomePage() {
  const { config } = usePublicConfig();
  const { business, pricing, printers } = config;
  const featuredMaterials = pricing.rules.materials.slice(0, 6);

  return (
    <div>
      <section className="hero-band">
        <div className="hero">
          <div>
            <p className="hero-eyebrow">
              <IconMapPin size={15} />
              <span>{business.publicPickupArea} · Local Pickup Only</span>
            </p>
            <h1>Custom 3D Printing for the Comox Valley</h1>
            <p className="hero-lead">{business.tagline}</p>
            <div className="hero-actions">
              <Link to="/quote" className="btn btn-primary">
                Get a Free Quote
              </Link>
              <Link to="/estimate" className="btn btn-secondary">
                Calculate an Estimate
              </Link>
              <Link to="/track" className="btn btn-ghost">
                Track Order
              </Link>
            </div>

            <div className="trust-strip" aria-label="Service highlights">
              <span className="trust-item">
                <IconSpark size={16} />
                Free model review
              </span>
              <span className="trust-item">
                <IconClock size={16} />
                Est. {pricing.rules.inStockMinDays}–{pricing.rules.inStockMaxDays} bus. days (in-stock, queue permitting)
              </span>
              <span className="trust-item">
                <IconShield size={16} />
                Private files &amp; local pickup
              </span>
            </div>
          </div>

          <div className="hero-visual-col">
            <div className="hero-visual-frame">
              <img
                src="/hero-studio.webp"
                alt="Sunlit workbench with colourful 3D-printed geometric decor, clips, and filament spools in ocean teal, coral, and sky blue"
                className="hero-visual-img"
                width={1200}
                height={900}
              />
            </div>

            <aside className="hero-specs" aria-label="Quick pricing and studio rates">
              <div className="row-between">
                <span className="small" style={{ fontWeight: 700 }}>Prices in Canadian dollars</span>
                <span className="badge badge-sky">No hidden fees</span>
              </div>
              <div className="hero-rate-grid">
                <div className="hero-rate-item">
                  <span className="hero-rate-label">PLA / PETG</span>
                  <span className="hero-rate-value">
                    {formatCad(pricing.rules.materials[0]?.ratePer100gCents ?? 1200)}/100g
                  </span>
                </div>
                <div className="hero-rate-item">
                  <span className="hero-rate-label">Machine time</span>
                  <span className="hero-rate-value">
                    {formatCad(pricing.rules.machineHourRateCents)}/hr
                  </span>
                </div>
                <div className="hero-rate-item">
                  <span className="hero-rate-label">Minimum order</span>
                  <span className="hero-rate-value">
                    {formatCad(pricing.rules.minimumOrderCents)}
                  </span>
                </div>
                <div className="hero-rate-item">
                  <span className="hero-rate-label">Deposit</span>
                  <span className="hero-rate-value">
                    {pricing.rules.standardDepositPercent}% · minimum {formatCad(pricing.rules.standardDepositMinCents)}
                  </span>
                </div>
                <div className="hero-rate-item">
                  <span className="hero-rate-label">Local pickup</span>
                  <span className="hero-rate-value" style={{ color: 'var(--color-accent)' }}>
                    Free
                  </span>
                </div>
                <div className="hero-rate-item">
                  <span className="hero-rate-label">In-stock turnaround</span>
                  <span className="hero-rate-value">
                    {pricing.rules.inStockMinDays}–{pricing.rules.inStockMaxDays} days
                  </span>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-header">
          <h2>How It Works</h2>
          <p className="muted">
            No customer account required. Pick a model, get a clear quote, send an e-Transfer deposit, and pick up in Courtenay.
          </p>
        </div>

        <div className="grid-steps">
          <div className="panel step-card card-hover">
            <div className="step-badge step-badge-1">01</div>
            <h3>Find or Upload a Model</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              We print from ready-to-print 3D files (we don't offer custom 3D modelling or CAD design). Upload an <code>.stl</code>, <code>.3mf</code>, <code>.obj</code>, or <code>.step</code> file for an instant 3D preview, or browse thousands of free models below and paste the link.
            </p>
            <div className="repo-links">
              <a
                href="https://makerworld.com"
                target="_blank"
                rel="noopener noreferrer"
                className="repo-link"
              >
                MakerWorld
                <IconExternal size={12} />
              </a>
              <a
                href="https://www.printables.com"
                target="_blank"
                rel="noopener noreferrer"
                className="repo-link"
              >
                Printables
                <IconExternal size={12} />
              </a>
              <a
                href="https://www.thingiverse.com"
                target="_blank"
                rel="noopener noreferrer"
                className="repo-link"
              >
                Thingiverse
                <IconExternal size={12} />
              </a>
            </div>
          </div>

          <div className="panel step-card card-hover">
            <div className="step-badge step-badge-2">02</div>
            <h3>Estimate &amp; Submit</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              Use the instant calculator if you know grams and print time, or send us your model and we will review the print data and slice it if needed for a free binding quote.
            </p>
          </div>

          <div className="panel step-card card-hover">
            <div className="step-badge step-badge-3">03</div>
            <h3>Confirm &amp; Deposit</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              Approve your reviewed quote and send the deposit via Interac e-Transfer. Production begins as soon as the deposit is confirmed.
            </p>
          </div>

          <div className="panel step-card card-hover">
            <div className="step-badge step-badge-4">04</div>
            <h3>Courtenay Pickup</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              Follow progress with your private link. Exact pickup instructions are shared once your print passes inspection. No shipping offered.
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-header-row">
          <div>
            <h2>Materials &amp; Rates</h2>
            <p className="muted">Priced transparently by total sliced filament weight in Canadian dollars.</p>
          </div>
          <div className="row filament-compare-actions">
            <FilamentComparison />
            <Link to="/materials" className="btn btn-secondary btn-sm">
              View All {pricing.rules.materials.length} Materials
            </Link>
          </div>
        </div>

        <div className="grid-3">
          {featuredMaterials.map((m, idx) => (
            <div key={m.code} className="panel card-hover stack-sm">
              <div className="row-between" style={{ flexWrap: 'nowrap' }}>
                <div className="row" style={{ gap: '9px', flexWrap: 'nowrap', minWidth: 0 }}>
                  <span
                    className="mat-dot"
                    style={{ background: MATERIAL_ACCENT_DOTS[idx % MATERIAL_ACCENT_DOTS.length] }}
                    aria-hidden="true"
                  />
                  <h3>{m.name}</h3>
                </div>
                {m.requiresEnclosure && <span className="badge badge-sky">Enclosed</span>}
              </div>
              <div className="material-card-rate">
                {formatCad(m.ratePer100gCents)}{' '}
                <span className="xsmall muted" style={{ fontWeight: 500, fontFamily: 'var(--font-sans)' }}>
                  / 100g
                </span>
              </div>
              <p className="small muted">{m.description}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="section-header">
          <h2>Local Workshop Equipment</h2>
          <p className="muted">
            Our dual-nozzle Bambu Lab X2D significantly reduces multi-colour purge waste and delivers cleaner support interfaces than single-nozzle setups.
          </p>
        </div>

        <div className="grid-2">
          {printers.map((p) => (
            <div key={p.code} className="panel card-hover stack-sm">
              <div className="row-between">
                <h3>{p.name}</h3>
                <span className={`badge ${p.isEnclosed ? 'badge-accent' : 'badge-sky'}`}>
                  {p.isEnclosed ? 'Enclosed · Heated Chamber' : 'Open Frame'}
                </span>
              </div>
              <p className="small muted">{p.notes}</p>
              <div className="spec-pill-row">
                <span className="spec-pill">
                  Single: {p.buildVolumeSingle.x}×{p.buildVolumeSingle.y}×{p.buildVolumeSingle.z} mm
                </span>
                {p.buildVolumeDual && (
                  <span className="spec-pill">
                    Dual: {p.buildVolumeDual.x}×{p.buildVolumeDual.y}×{p.buildVolumeDual.z} mm
                  </span>
                )}
              </div>
              {p.amsModel && (
                <p className="xsmall muted">Multi-colour system: {p.amsModel}</p>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="section-tight">
        <div className="cta-band">
          <div className="stack-sm">
            <h2>Ready to price a part?</h2>
            <p>
              Quotes are always free. Check our{' '}
              <Link to="/policies">deposit, refund &amp; Courtenay pickup policies</Link> anytime.
            </p>
          </div>
          <div className="row">
            <Link to="/estimate" className="btn btn-glass">
              Instant Estimate
            </Link>
            <Link to="/quote" className="btn btn-white">
              Request a Quote
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
