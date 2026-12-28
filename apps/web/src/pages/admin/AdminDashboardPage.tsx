import { useEffect, useState } from 'react';
import { formatCad } from '@cv3dp/core';
import { Link } from 'react-router-dom';
import { api, type AdminDashboardResponse } from '../../api/client.ts';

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
          <p className="small muted">Stage 1 overview — quick status across your studio.</p>
        </div>
        <Link to="/admin/quotes" className="btn btn-primary btn-sm">
          Open Quotes
        </Link>
      </div>

      <div className="grid-4">
        <div className="panel">
          <div className="xsmall muted">New Requests</div>
          <div className="stat-value">{data.counts.newRequests}</div>
        </div>
        <div className="panel">
          <div className="xsmall muted">Review / Slicing</div>
          <div className="stat-value">{data.counts.awaitingReview}</div>
        </div>
        <div className="panel">
          <div className="xsmall muted">Pricing Version</div>
          <div className="stat-value">v{data.counts.activePricingVersion}</div>
        </div>
        <div className="panel">
          <div className="xsmall muted">Printers</div>
          <div className="stat-value">{data.counts.printerCount}</div>
        </div>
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
                  {q.modelRepository || 'Description only'} · Pricing v{q.pricingVersionNumber}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="callout small muted">
        <strong>Coming next:</strong> Stage 2 adds spool-level filament inventory &amp; reservations. Stage 3 adds Google Drive file uploads, 3D preview, sliced <code>.gcode.3mf</code> import, and screenshot OCR. Stage 4 adds Interac e-Transfer confirmations plus email &amp; <code>ntfy</code> push alerts.
      </div>
    </div>
  );
}
