import { useEffect, useState } from 'react';
import { SPOOL_LOCATION_LABELS, formatCad } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { api, type AdminDashboardResponse } from '../../api/client.ts';
import { ColourSwatch } from '../../components/ColourSwatch.tsx';
import {
  IconAlert,
  IconLayers,
  IconQuotes,
  IconSpool,
} from '../../components/Icons.tsx';

export function AdminDashboardPage() {
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getDashboard()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load dashboard.'));
  }, []);

  if (error) return <div className="callout callout-danger">{error}</div>;
  if (!data) return <p className="muted">Loading dashboard...</p>;

  return (
    <div className="stack-lg">
      <div className="row-between">
        <div>
          <h1>Dashboard</h1>
          <p className="small muted">Quick studio status across quotes, filament stock, and reservations.</p>
        </div>
        <div className="row" style={{ gap: '8px' }}>
          <Link to="/admin/inventory" className="btn btn-secondary btn-sm">
            Inventory
          </Link>
          <Link to="/admin/quotes" className="btn btn-primary btn-sm">
            Open Quotes
          </Link>
        </div>
      </div>

      <div className="grid-4">
        <div className="panel kpi-card card-hover">
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>New Requests</span>
            <span className="kpi-icon kpi-icon-teal"><IconQuotes size={17} /></span>
          </div>
          <div className="stat-value">{data.counts.newRequests}</div>
        </div>
        <div className="panel kpi-card card-hover">
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>Active Spools</span>
            <span className="kpi-icon kpi-icon-sky"><IconSpool size={17} /></span>
          </div>
          <div className="stat-value">{data.counts.activeSpoolCount}</div>
          <div className="xsmall soft mono">
            {data.counts.totalPhysicalGrams} g on hand
          </div>
        </div>
        <div className="panel kpi-card card-hover">
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>Low-Stock Alerts</span>
            <span className="kpi-icon kpi-icon-coral"><IconAlert size={17} /></span>
          </div>
          <div className="stat-value" style={{ color: data.counts.lowStockCount > 0 ? 'var(--color-copper)' : undefined }}>
            {data.counts.lowStockCount}
          </div>
        </div>
        <div className="panel kpi-card card-hover">
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>Active Reservations</span>
            <span className="kpi-icon kpi-icon-emerald"><IconLayers size={17} /></span>
          </div>
          <div className="stat-value">{data.counts.activeReservationCount}</div>
          <div className="xsmall soft mono">
            {data.counts.totalReservedGrams} g held
          </div>
        </div>
      </div>

      {data.lowStockSpools.length > 0 && (
        <div className="panel stack">
          <div className="row-between">
            <h2>Low-Stock Filament</h2>
            <Link to="/admin/inventory?lowStock=1" className="small">
              Manage spools
            </Link>
          </div>
          <div className="stack-sm">
            {data.lowStockSpools.map((s) => (
              <Link
                key={s.id}
                to="/admin/inventory?lowStock=1"
                className="quote-card"
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                <div className="row-between">
                  <div className="row" style={{ gap: '10px' }}>
                    <ColourSwatch hex={s.swatchHex} size={26} />
                    <div>
                      <strong className="small">
                        {s.materialCode.replace(/_/g, ' ')} — {s.colourName}
                      </strong>
                      <div className="xsmall mono soft">
                        {s.spoolCode} · {SPOOL_LOCATION_LABELS[s.location]}
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-warn mono">{s.availableG} g avail</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="panel stack">
        <div className="row-between">
          <h2>Recent Quote Requests</h2>
          <Link to="/admin/quotes" className="small">
            View all ({data.counts.totalQuotes})
          </Link>
        </div>

        {data.recentQuotes.length === 0 ? (
          <p className="small muted">No quote requests yet. Requests submitted on the public form will appear here.</p>
        ) : (
          <div className="stack-sm">
            {data.recentQuotes.map((q) => (
              <Link
                key={q.id}
                to={`/admin/quotes?selected=${q.id}`}
                className="quote-card"
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                <div className="row-between">
                  <span className="mono small" style={{ fontWeight: 700 }}>
                    {q.quoteNumber}
                  </span>
                  <div className="row" style={{ gap: '6px' }}>
                    {q.isRush && <span className="badge badge-rush">Rush</span>}
                    <span className="badge badge-accent">{q.statusLabel}</span>
                  </div>
                </div>
                <div className="row-between small">
                  <span>{q.customerName}</span>
                  <span className="mono muted">
                    {q.estimatedTotalCents !== null ? formatCad(q.estimatedTotalCents) : 'Needs slicing'}
                  </span>
                </div>
                <div className="xsmall soft">
                  {q.modelRepository || 'Uploaded / description'} · Pricing v{q.pricingVersionNumber}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="callout callout-info small">
        <strong>Studio status:</strong> Pricing <strong>v{data.counts.activePricingVersion}</strong> · {data.counts.printerCount} printers configured. Private model uploads, 3D preview, sliced <code>.gcode.3mf</code> import, and screenshot OCR are active. Next up: Stage 4 adds order workflow, Interac e-Transfer payment tracking, pickup release, and notifications.
      </div>
    </div>
  );
}
