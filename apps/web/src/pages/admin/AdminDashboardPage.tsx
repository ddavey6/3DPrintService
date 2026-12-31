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
        <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <Link to="/admin/quotes" className="btn btn-primary btn-sm">
            Open Quotes
          </Link>
        </div>
      </div>

      <nav className="section-jump-pills" aria-label="Order queues">
        <Link className="chip" to="/admin/orders?view=awaiting_deposit">Deposits · {data.counts.awaitingDeposit}</Link>
        <Link className="chip" to="/admin/orders?view=production">Printing · {data.counts.inProduction}</Link>
        <Link className="chip" to="/admin/orders?view=pickup">Pickup · {data.counts.readyForPickup}</Link>
        <Link className="chip" to="/admin/orders?view=overdue">Overdue · {data.counts.overduePickup}</Link>
      </nav>
      <div className="grid-4">
        <Link to="/admin/quotes?status=quote_requested" className="panel kpi-card card-hover" style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>New Requests</span>
            <span className="kpi-icon kpi-icon-teal"><IconQuotes size={17} /></span>
          </div>
          <div className="stat-value">{data.counts.newRequests}</div>
          <div className="xsmall soft">
            {data.counts.awaitingDeposit} awaiting deposit
          </div>
        </Link>
        <Link to="/admin/orders" className="panel kpi-card card-hover" style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>Active Orders</span>
            <span className="kpi-icon kpi-icon-sky"><IconLayers size={17} /></span>
          </div>
          <div className="stat-value">{data.counts.inProduction + data.counts.awaitingFilament}</div>
          <div className="xsmall soft">
            {data.counts.readyForPickup} ready · {data.counts.overduePickup} overdue
          </div>
        </Link>
        <Link to="/admin/reports" className="panel kpi-card card-hover" style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>Net Collected</span>
            <span className="kpi-icon kpi-icon-emerald"><IconSpool size={17} /></span>
          </div>
          <div className="stat-value" style={{ fontSize: 'clamp(1.25rem, 2.2vw, 1.65rem)' }}>
            {formatCad(data.counts.netCollectedCents)}
          </div>
          <div className="xsmall soft mono">
            {formatCad(data.counts.outstandingBalanceCents)} balance due
          </div>
        </Link>
        <Link to="/admin/inventory?lowStock=1" className="panel kpi-card card-hover" style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className="kpi-head">
            <span className="xsmall muted" style={{ fontWeight: 600 }}>Low-Stock Alerts</span>
            <span className="kpi-icon kpi-icon-coral"><IconAlert size={17} /></span>
          </div>
          <div className="stat-value" style={{ color: data.counts.lowStockCount > 0 ? 'var(--color-copper)' : undefined }}>
            {data.counts.lowStockCount}
          </div>
          <div className="xsmall soft mono">
            {data.counts.activeSpoolCount} spools · {data.counts.totalPhysicalGrams} g
          </div>
        </Link>
      </div>

      <div className="panel-subtle row-between" style={{ flexWrap: 'wrap', gap: '12px', padding: '12px 16px' }}>
        <div className="row" style={{ gap: '18px', flexWrap: 'wrap' }}>
          <div className="xsmall">
            <span className="soft">Month revenue: </span>
            <strong className="mono">{formatCad(data.counts.monthlyRevenueCents ?? 0)}</strong>
          </div>
          <div className="xsmall">
            <span className="soft">Net collected: </span>
            <strong className="mono">{formatCad(data.counts.netCollectedCents)}</strong>
          </div>
          <div className="xsmall">
            <span className="soft">Outstanding balance: </span>
            <strong className="mono">{formatCad(data.counts.outstandingBalanceCents)}</strong>
          </div>
        </div>
        <Link to="/admin/reports" className="xsmall" style={{ fontWeight: 700 }}>
          Reports &amp; Profit →
        </Link>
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
          <h2>Printers &amp; Sync Status</h2>
          <Link to="/admin/printers" className="small">
            Open Printers &amp; Sync
          </Link>
        </div>
        <div className="printer-status-strip">
          {data.printers.map((p) => (
            <Link key={p.id} to="/admin/printers" className="printer-strip-card">
              <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                <strong className="small">{p.name}</strong>
                <span className={`sync-pill ${p.syncHealth.health}`}>
                  {p.syncHealth.label}
                </span>
              </div>
              <div className="xsmall soft mono">
                {p.availabilityStatus} · {p.operatingHours} h ·{' '}
                {p.syncVerifiedOnHardware ? 'hardware verified' : 'PoC pending'}
              </div>
            </Link>
          ))}
        </div>
        {data.counts.unreconciledPrintJobs > 0 && (
          <div className="xsmall" style={{ color: 'var(--color-warn-ink)' }}>
            <strong>{data.counts.unreconciledPrintJobs}</strong> finished print job
            {data.counts.unreconciledPrintJobs === 1 ? '' : 's'} waiting for filament reconciliation.
          </div>
        )}
      </div>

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

      <div className="callout callout-info small row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <span>
          <strong>Studio health:</strong> Pricing <strong>v{data.counts.activePricingVersion}</strong> · Month revenue <strong>{formatCad(data.counts.monthlyRevenueCents ?? 0)}</strong> · {data.counts.printerCount} printers · {data.counts.activeReservationCount} reservations ({data.counts.totalReservedGrams} g held) · {data.counts.brevoSentToday}/300 emails today.
        </span>
        <Link to="/admin/settings" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
          Settings &amp; Backup →
        </Link>
      </div>
    </div>
  );
}
