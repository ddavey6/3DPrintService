import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatCad, formatDuration } from '@cv3dp/core';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type TrackedQuoteResponse } from '../api/client.ts';
import { IconCheck } from '../components/Icons.tsx';

const STAGE_STEPS = [
  { key: 'submitted', label: 'Received' },
  { key: 'reviewing', label: 'Reviewing' },
  { key: 'awaiting_you', label: 'Confirmation' },
  { key: 'printing', label: 'Printing' },
  { key: 'pickup', label: 'Pickup' },
];

function getStepIndex(stage: TrackedQuoteResponse['customerStatus']['stage']): number {
  switch (stage) {
    case 'submitted':
      return 0;
    case 'reviewing':
      return 1;
    case 'awaiting_you':
      return 2;
    case 'materials':
    case 'printing':
      return 3;
    case 'pickup':
    case 'done':
      return 4;
    default:
      return -1;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function TrackOrderPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [inputCode, setInputCode] = useState(token ?? '');
  const [data, setData] = useState<TrackedQuoteResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState<string | null>(null);

  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptNote, setAcceptNote] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const loadTracked = useCallback((tk: string) => {
    setLoading(true);
    setError(null);
    return api
      .getTrackedQuote(tk)
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to find that tracking link.');
        setData(null);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!token) {
      setData(null);
      setLoading(false);
      return;
    }
    void loadTracked(token);
  }, [token, loadTracked]);

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = inputCode.trim();
    if (!cleaned) return;
    const maybeToken = cleaned.includes('/track/')
      ? cleaned.split('/track/').pop()?.split('?')[0] ?? cleaned
      : cleaned;
    navigate(`/track/${encodeURIComponent(maybeToken)}`);
  };

  const handleAccept = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !acceptTerms) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      await api.acceptQuote(token, {
        acceptedTerms: true,
        customerNote: acceptNote.trim() || undefined,
      });
      await loadTracked(token);
    } catch (err) {
      setAcceptError(err instanceof Error ? err.message : 'Unable to accept quote.');
    } finally {
      setAccepting(false);
    }
  };

  const activeIdx = data ? getStepIndex(data.customerStatus.stage) : -1;
  const canAccept =
    data &&
    (data.status === 'quote_sent' || data.status === 'awaiting_customer_acceptance') &&
    Boolean(data.approvedQuote);
  const quoteExpired =
    data?.quoteExpiresAt ? Date.parse(data.quoteExpiresAt) <= Date.now() : false;

  return (
    <div className="stack-lg" style={{ maxWidth: '760px', margin: '0 auto' }}>
      <div className="section-header" style={{ marginBottom: 0 }}>
        <h1>Track Your Quote or Order</h1>
        <p className="muted">
          Paste the private tracking code or link you received when submitting your request.
        </p>
      </div>

      <form className="panel row" onSubmit={handleLookup} style={{ alignItems: 'flex-end' }}>
        <div className="field" style={{ flex: 1, minWidth: '220px' }}>
          <label htmlFor="track-token-input">Private Tracking Link or Code</label>
          <input
            id="track-token-input"
            className="input mono"
            type="text"
            placeholder="Paste tracking link or code..."
            value={inputCode}
            onChange={(e) => setInputCode(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary">
          Check Status
        </button>
      </form>

      {loading && <p className="muted">Looking up your request...</p>}
      {error && <div className="callout callout-danger">{error}</div>}

      {data && (
        <div className="panel panel-lg stack">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <div className="xsmall soft mono">REFERENCE</div>
              <h2 id="tracked-quote-number" className="mono">
                {data.quoteNumber}
              </h2>
            </div>
            <div className="row" style={{ gap: '8px' }}>
              {data.isRush && <span className="badge badge-rush">Rush</span>}
              <span id="tracked-status-label" className="badge badge-accent">
                {data.customerStatus.label}
              </span>
            </div>
          </div>

          <p className="muted">{data.customerStatus.description}</p>

          {activeIdx >= 0 && (
            <div className="tracker-steps" aria-label="Order progress steps">
              {STAGE_STEPS.map((step, idx) => {
                const isDone = idx < activeIdx || data.customerStatus.stage === 'done';
                const isCurrent = !isDone && idx === activeIdx;
                return (
                  <div
                    key={step.key}
                    className={`tracker-step${isDone ? ' done' : isCurrent ? ' current' : ''}`}
                  >
                    {isDone && <IconCheck size={14} />}
                    <span>{step.label}</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Interac e-Transfer Deposit Instructions */}
          {data.status === 'awaiting_deposit' && data.depositInstructions && (
            <div id="deposit-instructions-card" className="deposit-card stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                <h3>Interac e-Transfer Deposit Instructions</h3>
                <span className="badge badge-ok">Quote Accepted</span>
              </div>
              <p className="small">{data.depositInstructions.instructions}</p>
              <div className="summary-lines" style={{ margin: '4px 0' }}>
                <div className="summary-line">
                  <span>Deposit Amount Due</span>
                  <strong className="mono">{formatCad(data.depositInstructions.depositCents)}</strong>
                </div>
                <div className="summary-line">
                  <span>Send e-Transfer To</span>
                  <span className="row" style={{ gap: '6px' }}>
                    <strong className="mono">{data.depositInstructions.interacEmail}</strong>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ minHeight: '28px', padding: '0 8px' }}
                      onClick={() => {
                        void navigator.clipboard?.writeText(data.depositInstructions!.interacEmail);
                        setCopiedEmail(true);
                        setTimeout(() => setCopiedEmail(false), 2000);
                      }}
                    >
                      {copiedEmail ? 'Copied' : 'Copy'}
                    </button>
                  </span>
                </div>
                <div className="summary-line">
                  <span>Include Quote Reference</span>
                  <strong className="mono">{data.depositInstructions.reference}</strong>
                </div>
              </div>
              <p className="xsmall muted">
                Production begins once we manually confirm receipt of your deposit. Your exact Courtenay pickup address is shared only after your print passes quality inspection.
              </p>
            </div>
          )}

          {/* Reviewed Binding Quote or Confirmed Quote */}
          {data.approvedQuote ? (
            <div className="panel-subtle stack-sm" id="reviewed-binding-quote-card">
              <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                <strong className="small">
                  {data.acceptedAt ? 'Confirmed Order Quote' : 'Reviewed Binding Quote'}
                </strong>
                <span className="badge badge-ok">
                  {data.acceptedAt ? 'Accepted' : 'Reviewed in Bambu Studio'}
                </span>
              </div>

              <div className="summary-lines" style={{ margin: '6px 0' }}>
                <div className="summary-line small">
                  <span>Material ({data.approvedQuote.totalFilamentGrams} g)</span>
                  <span className="mono">{formatCad(data.approvedQuote.materialTotalCents)}</span>
                </div>
                <div className="summary-line small">
                  <span>Machine time ({formatDuration(data.approvedQuote.totalPrintMinutes)})</span>
                  <span className="mono">{formatCad(data.approvedQuote.machineTotalCents)}</span>
                </div>
                {data.approvedQuote.minimumOrderAdjustmentCents > 0 && (
                  <div className="summary-line small">
                    <span>Minimum order adjustment</span>
                    <span className="mono">{formatCad(data.approvedQuote.minimumOrderAdjustmentCents)}</span>
                  </div>
                )}
                {data.approvedQuote.cadDesignCents > 0 && (
                  <div className="summary-line small">
                    <span>Custom CAD design</span>
                    <span className="mono">{formatCad(data.approvedQuote.cadDesignCents)}</span>
                  </div>
                )}
                {data.approvedQuote.finishingCents > 0 && (
                  <div className="summary-line small">
                    <span>Finishing &amp; assembly</span>
                    <span className="mono">{formatCad(data.approvedQuote.finishingCents)}</span>
                  </div>
                )}
                {data.approvedQuote.rushSurchargeCents > 0 && (
                  <div className="summary-line small">
                    <span>Rush surcharge</span>
                    <span className="mono">{formatCad(data.approvedQuote.rushSurchargeCents)}</span>
                  </div>
                )}
                {data.approvedQuote.specialOrderSurchargeCents > 0 && (
                  <div className="summary-line small">
                    <span>Special-order filament procurement</span>
                    <span className="mono">{formatCad(data.approvedQuote.specialOrderSurchargeCents)}</span>
                  </div>
                )}
                {data.approvedQuote.discountCents > 0 && (
                  <div className="summary-line small">
                    <span>Discount</span>
                    <span className="mono">-{formatCad(data.approvedQuote.discountCents)}</span>
                  </div>
                )}
                {data.approvedQuote.gstCents > 0 && (
                  <div className="summary-line small">
                    <span>GST</span>
                    <span className="mono">{formatCad(data.approvedQuote.gstCents)}</span>
                  </div>
                )}
                {data.approvedQuote.pstCents > 0 && (
                  <div className="summary-line small">
                    <span>BC PST</span>
                    <span className="mono">{formatCad(data.approvedQuote.pstCents)}</span>
                  </div>
                )}
                <div className="summary-line summary-line-total">
                  <span>Total (CAD)</span>
                  <span className="mono">{formatCad(data.approvedQuote.grandTotalCents)}</span>
                </div>
                <div className="summary-line summary-line-deposit small">
                  <span>Required Deposit ({data.approvedQuote.depositReason})</span>
                  <span className="mono">{formatCad(data.approvedQuote.depositCents)}</span>
                </div>
                <div className="summary-line xsmall muted">
                  <span>Balance due at pickup</span>
                  <span className="mono">{formatCad(data.approvedQuote.balanceAtPickupCents)}</span>
                </div>
              </div>

              <div className="xsmall muted">
                Estimated turnaround: <strong>{data.approvedQuote.turnaroundMinDays}–{data.approvedQuote.turnaroundMaxDays} business days</strong>
                {data.quoteExpiresAt && !data.acceptedAt && (
                  <> · Quote valid until <strong>{new Date(data.quoteExpiresAt).toLocaleDateString('en-CA')}</strong></>
                )}
              </div>

              {data.approvedQuote.specialOrderLines.length > 0 && (
                <p className="xsmall muted">
                  Note: Any unused filament from special-order spools remains Comox Valley 3D Printing studio property unless otherwise agreed.
                </p>
              )}

              {data.approvedQuote.publicNote && (
                <div className="callout xsmall">{data.approvedQuote.publicNote}</div>
              )}

              {canAccept && !quoteExpired && (
                <form className="stack-sm" style={{ marginTop: '8px' }} onSubmit={handleAccept}>
                  <div className="field">
                    <label htmlFor="accept-note">Optional Note Before Accepting</label>
                    <input
                      id="accept-note"
                      className="input"
                      placeholder="Preferred pickup days, colour confirmation, etc."
                      value={acceptNote}
                      onChange={(e) => setAcceptNote(e.target.value)}
                    />
                  </div>
                  <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
                    <input
                      id="accept-quote-terms"
                      type="checkbox"
                      checked={acceptTerms}
                      onChange={(e) => setAcceptTerms(e.target.checked)}
                    />
                    <span className="small">
                      I accept this reviewed quote ({formatCad(data.approvedQuote.grandTotalCents)} CAD) and the{' '}
                      <Link to="/policies" target="_blank">deposit, cancellation, and local Courtenay pickup policies</Link>.
                    </span>
                  </label>
                  {acceptError && <div className="callout callout-danger small">{acceptError}</div>}
                  <button
                    id="accept-quote-btn"
                    type="submit"
                    className="btn btn-primary"
                    disabled={!acceptTerms || accepting}
                  >
                    {accepting ? 'Confirming...' : 'Accept Quote & View Deposit Instructions'}
                  </button>
                </form>
              )}

              {canAccept && quoteExpired && (
                <div className="callout callout-warn small">
                  This quote has expired. Please contact us so we can refresh pricing and filament availability.
                </div>
              )}
            </div>
          ) : data.estimate ? (
            <div className="panel-subtle stack-sm">
              <div className="row-between">
                <strong className="small">Preliminary Non-Binding Estimate</strong>
                <span className="badge badge-warn">Pending review</span>
              </div>
              <div className="row-between small">
                <span className="muted">
                  {data.estimate.totalFilamentGrams} g · {formatDuration(data.estimate.totalPrintMinutes)}
                </span>
                <span className="mono" style={{ fontWeight: 700 }}>
                  {formatCad(data.estimate.grandTotalCents)}
                </span>
              </div>
              <div className="row-between xsmall muted">
                <span>Est. deposit (once approved)</span>
                <span className="mono">{formatCad(data.estimate.depositCents)}</span>
              </div>
            </div>
          ) : null}

          <hr className="divider" />

          <ul className="spec-list">
            <li>
              <span className="spec-label">Submitted by</span>
              <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                {data.customerName} ({data.customerEmailMasked})
              </span>
            </li>
            <li>
              <span className="spec-label">Materials</span>
              <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                {data.materials
                  .map((m) => `${m.materialCode.replace(/_/g, ' ')}${m.colourName ? ` (${m.colourName})` : ''}`)
                  .join(', ')}
              </span>
            </li>
            <li>
              <span className="spec-label">Quantity</span>
              <span className="spec-value">{data.quantity}</span>
            </li>
            {data.externalModelUrl && (
              <li>
                <span className="spec-label">Model Link</span>
                <a href={data.externalModelUrl} target="_blank" rel="noopener noreferrer">
                  Open on {data.modelRepository || 'External Site'}
                </a>
              </li>
            )}
            <li>
              <span className="spec-label">Pricing snapshot</span>
              <span className="spec-value">v{data.pricingVersionNumber}</span>
            </li>
          </ul>

          {data.files && data.files.length > 0 && (
            <div className="stack-sm">
              <div className="xsmall muted" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                Attached Model Files (Private)
              </div>
              {data.files.map((f) => (
                <div key={f.id} className="file-item xsmall">
                  <span className="mono" style={{ fontWeight: 600 }}>{f.originalFilename}</span>
                  <span className="muted">
                    {formatBytes(f.sizeBytes)}
                    {f.dimensions ? ` · ${f.dimensions.xMm}×${f.dimensions.yMm}×${f.dimensions.zMm} mm` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}

          <p className="xsmall soft">
            Exact Courtenay pickup instructions are shared only after your print passes quality inspection. Questions? <Link to="/policies">View our policies</Link>.
          </p>
        </div>
      )}
    </div>
  );
}
