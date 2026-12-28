import { formatCad } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { usePublicConfig } from '../context/ConfigContext.tsx';

export function HomePage() {
  const { config } = usePublicConfig();
  const { business, pricing, printers } = config;
  const featuredMaterials = pricing.rules.materials.slice(0, 6);

  return (
    <div>
      <section className="hero">
        <div>
          <p className="hero-eyebrow">{business.publicPickupArea} · Local Pickup Only</p>
          <h1>Custom 3D Printing for the Comox Valley</h1>
          <p className="hero-lead">{business.tagline}</p>
          <div className="hero-actions">
            <Link to="/estimate" className="btn btn-primary">
              Get an Instant Estimate
            </Link>
            <Link to="/quote" className="btn btn-secondary">
              Request a Quote
            </Link>
            <Link to="/track" className="btn btn-ghost">
              Track Order
            </Link>
          </div>
        </div>

        <aside className="hero-specs" aria-label="Quick pricing and studio specs">
          <h3>Straightforward CAD Pricing</h3>
          <ul className="spec-list">
            <li>
              <span className="spec-label">Standard PLA / PETG</span>
              <span className="spec-value">
                {formatCad(pricing.rules.materials[0]?.ratePer100gCents ?? 1200)} / 100g
              </span>
            </li>
            <li>
              <span className="spec-label">Machine time</span>
              <span className="spec-value">{formatCad(pricing.rules.machineHourRateCents)} / hr</span>
            </li>
            <li>
              <span className="spec-label">Minimum order</span>
              <span className="spec-value">{formatCad(pricing.rules.minimumOrderCents)}</span>
            </li>
            <li>
              <span className="spec-label">Standard deposit</span>
              <span className="spec-value">
                {pricing.rules.standardDepositPercent}% or {formatCad(pricing.rules.standardDepositMinCents)}
              </span>
            </li>
            <li>
              <span className="spec-label">Quotes &amp; local pickup</span>
              <span className="spec-value">Free</span>
            </li>
            <li>
              <span className="spec-label">Typical in-stock turnaround</span>
              <span className="spec-value">
                {pricing.rules.inStockMinDays}–{pricing.rules.inStockMaxDays} bus. days
              </span>
            </li>
          </ul>
        </aside>
      </section>

      <section className="section">
        <div className="section-header">
          <h2>How It Works</h2>
          <p className="muted">
            No customer account required. Find a model, request a reviewed quote, send an e-Transfer deposit, and pick up in Courtenay.
          </p>
        </div>

        <div className="grid-steps">
          <div className="panel">
            <div className="step-num">01</div>
            <h3>Find a Model</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              Browse free 3D designs online and copy the model link (direct file upload is coming in Stage 3).
            </p>
            <div className="repo-links">
              <a
                href="https://makerworld.com"
                target="_blank"
                rel="noopener noreferrer"
                className="repo-link"
              >
                MakerWorld
              </a>
              <a
                href="https://www.printables.com"
                target="_blank"
                rel="noopener noreferrer"
                className="repo-link"
              >
                Printables
              </a>
              <a
                href="https://www.thingiverse.com"
                target="_blank"
                rel="noopener noreferrer"
                className="repo-link"
              >
                Thingiverse
              </a>
            </div>
          </div>

          <div className="panel">
            <div className="step-num">02</div>
            <h3>Estimate &amp; Submit</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              Use the instant calculator if you know grams and print time, or send us the link and we will slice it in Bambu Studio for a free exact quote.
            </p>
          </div>

          <div className="panel">
            <div className="step-num">03</div>
            <h3>Confirm &amp; Deposit</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              Approve your reviewed quote and send the deposit via Interac e-Transfer. Production starts once the deposit is confirmed.
            </p>
          </div>

          <div className="panel">
            <div className="step-num">04</div>
            <h3>Courtenay Pickup</h3>
            <p className="small muted" style={{ marginTop: '8px' }}>
              Track progress with your private link. Exact pickup instructions are shared once your finished print passes inspection. No shipping offered.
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
          <Link to="/materials" className="btn btn-secondary btn-sm">
            View All {pricing.rules.materials.length} Materials
          </Link>
        </div>

        <div className="grid-3">
          {featuredMaterials.map((m) => (
            <div key={m.code} className="panel stack-sm">
              <div className="row-between">
                <h3>{m.name}</h3>
                {m.requiresEnclosure && <span className="badge">Enclosed</span>}
              </div>
              <div className="material-card-rate">
                {formatCad(m.ratePer100gCents)}{' '}
                <span className="xsmall muted" style={{ fontWeight: 500 }}>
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
            <div key={p.code} className="panel stack-sm">
              <div className="row-between">
                <h3>{p.name}</h3>
                <span className={`badge ${p.isEnclosed ? 'badge-accent' : ''}`}>
                  {p.isEnclosed ? 'Enclosed · Heated Chamber' : 'Open Frame'}
                </span>
              </div>
              <p className="small muted">{p.notes}</p>
              <div className="row xsmall mono soft" style={{ marginTop: '4px' }}>
                <span>
                  Single: {p.buildVolumeSingle.x}×{p.buildVolumeSingle.y}×{p.buildVolumeSingle.z} mm
                </span>
                {p.buildVolumeDual && (
                  <span>
                    · Dual: {p.buildVolumeDual.x}×{p.buildVolumeDual.y}×{p.buildVolumeDual.z} mm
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
        <div className="panel panel-lg row-between">
          <div className="stack-sm">
            <h2>Ready to price a part?</h2>
            <p className="muted">
              Quotes are always free. Check our <Link to="/policies">deposit, refund &amp; Courtenay pickup policies</Link> anytime.
            </p>
          </div>
          <div className="row">
            <Link to="/estimate" className="btn btn-secondary">
              Instant Estimate
            </Link>
            <Link to="/quote" className="btn btn-primary">
              Request a Quote
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
