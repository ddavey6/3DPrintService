import { formatCad } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { usePublicConfig } from '../context/ConfigContext.tsx';

export function MaterialsPage() {
  const { config } = usePublicConfig();
  const { pricing } = config;

  return (
    <div className="stack-lg">
      <div className="section-header-row" style={{ marginBottom: 0 }}>
        <div>
          <h1>Materials &amp; Rates</h1>
          <p className="muted">
            All rates are in Canadian dollars (CAD) per 100 grams of total sliced filament, plus {formatCad(pricing.rules.machineHourRateCents)}/hr machine time ({formatCad(pricing.rules.minimumOrderCents)} minimum order).
          </p>
        </div>
        <Link to="/estimate" className="btn btn-primary btn-sm">
          Open Calculator
        </Link>
      </div>

      <div className="callout">
        <strong>Live Spool &amp; Colour Inventory (Stage 2):</strong> We stock a wide range of Bambu Lab colours and can special-order specific shades. Per-spool live stock levels are launching in Stage 2 — for now, tell us your preferred colour when requesting a quote.
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Material</th>
              <th>Price / 100g</th>
              <th>Printers</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {pricing.rules.materials.map((m) => (
              <tr key={m.code}>
                <td>
                  <strong>{m.name}</strong>
                </td>
                <td className="mono">{formatCad(m.ratePer100gCents)}</td>
                <td>
                  <div className="row" style={{ gap: '6px' }}>
                    <span className="badge badge-accent">
                      {m.requiresEnclosure ? 'X2D Enclosed' : 'X2D / A1 Mini'}
                    </span>
                    {!m.amsCompatible && <span className="badge">External Spool</span>}
                  </div>
                </td>
                <td className="small muted">{m.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid-2">
        <div className="panel stack-sm">
          <h3>Additional Service Rates</h3>
          <ul className="spec-list">
            <li>
              <span className="spec-label">Custom CAD design</span>
              <span className="spec-value">{formatCad(pricing.rules.cadDesignHourlyCents)} / hr</span>
            </li>
            <li>
              <span className="spec-label">Extensive finishing &amp; assembly</span>
              <span className="spec-value">{formatCad(pricing.rules.finishingHourlyCents)} / hr</span>
            </li>
            <li>
              <span className="spec-label">Rush surcharge</span>
              <span className="spec-value">+{pricing.rules.rushSurchargePercent}%</span>
            </li>
            <li>
              <span className="spec-label">Quotes &amp; local pickup</span>
              <span className="spec-value">Free</span>
            </li>
          </ul>
        </div>
        <div className="panel stack-sm">
          <h3>Turnaround Estimates</h3>
          <ul className="spec-list">
            <li>
              <span className="spec-label">In-stock filament</span>
              <span className="spec-value">
                {pricing.rules.inStockMinDays}–{pricing.rules.inStockMaxDays} business days
              </span>
            </li>
            <li>
              <span className="spec-label">Insufficient stock / restock</span>
              <span className="spec-value">
                {pricing.rules.insufficientStockMinDays}–{pricing.rules.insufficientStockMaxDays} business days
              </span>
            </li>
            <li>
              <span className="spec-label">Special-order filament</span>
              <span className="spec-value">
                {pricing.rules.specialOrderMinDays}–{pricing.rules.specialOrderMaxDays} business days
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
