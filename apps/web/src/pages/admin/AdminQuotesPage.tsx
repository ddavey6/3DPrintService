import { useCallback, useEffect, useState } from 'react';
import {
  ALLOWED_ORDER_TRANSITIONS,
  ORDER_STATUS_LABELS,
  formatCad,
  formatDuration,
  type OrderStatus,
} from '@cv3dp/core';
import { useSearchParams } from 'react-router-dom';
import {
  api,
  type AdminQuoteDetail,
  type AdminQuoteListItem,
} from '../../api/client.ts';

const FILTER_CHIPS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'quote_requested', label: 'New' },
  { value: 'awaiting_review', label: 'Review' },
  { value: 'awaiting_slicing', label: 'Slicing' },
  { value: 'quote_prepared', label: 'Prepared' },
  { value: 'cancelled', label: 'Cancelled' },
];

export function AdminQuotesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [quotes, setQuotes] = useState<AdminQuoteListItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const selectedIdParam = Number(searchParams.get('selected') || '0');
  const [detail, setDetail] = useState<AdminQuoteDetail | null>(null);
  const [draftStatus, setDraftStatus] = useState<OrderStatus>('quote_requested');
  const [draftNotes, setDraftNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const loadQuotes = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listQuotes({ status: statusFilter, q: search });
      setQuotes(res.quotes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quotes.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadQuotes();
  }, [loadQuotes]);

  const loadDetail = useCallback(async (id: number) => {
    setSaveMessage(null);
    try {
      const res = await api.getQuoteDetail(id);
      setDetail(res);
      setDraftStatus(res.quote.status);
      setDraftNotes(res.quote.adminNotes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quote detail.');
    }
  }, []);

  useEffect(() => {
    if (selectedIdParam > 0) {
      void loadDetail(selectedIdParam);
    } else if (quotes.length > 0 && !detail) {
      void loadDetail(quotes[0]!.id);
    }
  }, [selectedIdParam, quotes, detail, loadDetail]);

  const handleSave = async () => {
    if (!detail) return;
    setSaving(true);
    setSaveMessage(null);
    setError(null);
    try {
      await api.updateQuote(detail.quote.id, {
        status: draftStatus !== detail.quote.status ? draftStatus : undefined,
        adminNotes: draftNotes,
      });
      await Promise.all([loadQuotes(), loadDetail(detail.quote.id)]);
      setSaveMessage('Quote updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save quote changes.');
    } finally {
      setSaving(false);
    }
  };

  const allowedNextStatuses: OrderStatus[] = detail
    ? [detail.quote.status, ...ALLOWED_ORDER_TRANSITIONS[detail.quote.status]]
    : [];

  return (
    <div className="stack">
      <div>
        <h1>Quotes</h1>
        <p className="small muted">Search, review model links, and update quote statuses. Pricing snapshots stay locked to their original version.</p>
      </div>

      <div className="row">
        <input
          id="admin-quote-search"
          className="input"
          type="search"
          placeholder="Search quote #, customer, or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ flex: 1, minWidth: '200px' }}
        />
      </div>

      <div className="chip-row">
        {FILTER_CHIPS.map((c) => (
          <button
            key={c.value}
            type="button"
            className={`chip${statusFilter === c.value ? ' active' : ''}`}
            onClick={() => setStatusFilter(c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {error && <div className="callout callout-danger small">{error}</div>}

      <div className="admin-quotes-grid">
        <div className="stack-sm">
          {loading ? (
            <p className="small muted">Loading quotes...</p>
          ) : quotes.length === 0 ? (
            <div className="panel small muted">No matching quote requests.</div>
          ) : (
            quotes.map((q) => (
              <button
                key={q.id}
                type="button"
                className={`quote-card${detail?.quote.id === q.id ? ' selected' : ''}`}
                onClick={() => {
                  setSearchParams({ selected: String(q.id) });
                  void loadDetail(q.id);
                }}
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
                  <span className="mono">
                    {q.estimatedTotalCents !== null ? formatCad(q.estimatedTotalCents) : 'Pending slice'}
                  </span>
                </div>
                <div className="xsmall soft">
                  {q.modelRepository || 'Description only'} · Qty {q.quantity} · v{q.pricingVersionNumber}
                </div>
              </button>
            ))
          )}
        </div>

        <div>
          {!detail ? (
            <div className="panel small muted">Select a quote to inspect details.</div>
          ) : (
            <div className="panel stack">
              <div className="row-between">
                <div>
                  <div className="xsmall mono soft">PRICING SNAPSHOT v{detail.quote.pricingVersionNumber}</div>
                  <h2 className="mono">{detail.quote.quoteNumber}</h2>
                </div>
                <span className="badge badge-accent">{detail.quote.statusLabel}</span>
              </div>

              <ul className="spec-list">
                <li>
                  <span className="spec-label">Customer</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.quote.customerName}
                  </span>
                </li>
                <li>
                  <span className="spec-label">Email</span>
                  <a href={`mailto:${detail.quote.customerEmail}`}>{detail.quote.customerEmail}</a>
                </li>
                {detail.quote.customerPhone && (
                  <li>
                    <span className="spec-label">Phone</span>
                    <span className="spec-value">{detail.quote.customerPhone}</span>
                  </li>
                )}
                {detail.quote.externalModelUrl && (
                  <li>
                    <span className="spec-label">Model Link</span>
                    <a
                      href={detail.quote.externalModelUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open on {detail.quote.modelRepository || 'External Site'}
                    </a>
                  </li>
                )}
                <li>
                  <span className="spec-label">Materials</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.quote.materials
                      .map((m) => `${m.materialCode}${m.colourName ? ` (${m.colourName})` : ''}`)
                      .join(', ')}
                  </span>
                </li>
                <li>
                  <span className="spec-label">Quantity / Quality</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.quote.quantity} · {detail.quote.qualityRequirement}
                  </span>
                </li>
              </ul>

              {detail.quote.modelDescription && (
                <div className="panel-subtle small">
                  <strong>Description:</strong> {detail.quote.modelDescription}
                </div>
              )}
              {detail.quote.notes && (
                <div className="panel-subtle small">
                  <strong>Customer notes:</strong> {detail.quote.notes}
                </div>
              )}

              {detail.quote.estimate && (
                <div className="panel-subtle stack-sm">
                  <div className="row-between small">
                    <strong>Preliminary Estimate (v{detail.quote.pricingVersionNumber})</strong>
                    <span id="admin-detail-est-total" className="mono" style={{ fontWeight: 700 }}>
                      {formatCad(detail.quote.estimate.grandTotalCents)}
                    </span>
                  </div>
                  <div className="xsmall muted">
                    {detail.quote.estimate.totalFilamentGrams} g ·{' '}
                    {formatDuration(detail.quote.estimate.totalPrintMinutes)} · Est. deposit{' '}
                    {formatCad(detail.quote.estimate.depositCents)}
                  </div>
                </div>
              )}

              <hr className="divider" />

              <div className="field">
                <label htmlFor="admin-quote-status">Status (enforces valid state transitions)</label>
                <select
                  id="admin-quote-status"
                  className="select"
                  value={draftStatus}
                  onChange={(e) => setDraftStatus(e.target.value as OrderStatus)}
                >
                  {allowedNextStatuses.map((s) => (
                    <option key={s} value={s}>
                      {ORDER_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="admin-quote-notes">Private Admin Notes (never shown to customer)</label>
                <textarea
                  id="admin-quote-notes"
                  className="textarea"
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder="Slicer notes, printer assignment, follow-up details..."
                />
              </div>

              {saveMessage && <div className="callout callout-ok small">{saveMessage}</div>}

              <button
                id="admin-quote-save-btn"
                type="button"
                className="btn btn-primary"
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>

              {detail.events.length > 0 && (
                <div className="stack-sm">
                  <div className="xsmall muted" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                    History
                  </div>
                  {detail.events.map((ev) => (
                    <div key={ev.id} className="xsmall muted row-between">
                      <span>
                        {ev.fromStatus ? `${ev.fromStatus} → ` : ''}
                        <strong>{ev.toStatus}</strong>
                      </span>
                      <span className="mono">{new Date(ev.createdAt).toLocaleString('en-CA')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
