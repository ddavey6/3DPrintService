import { useEffect, useState, type FormEvent } from 'react';
import { formatCad, formatDuration } from '@cv3dp/core';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type TrackedQuoteResponse } from '../api/client.ts';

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

export function TrackOrderPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [inputCode, setInputCode] = useState(token ?? '');
  const [data, setData] = useState<TrackedQuoteResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setData(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getTrackedQuote(token)
      .then((res) => {
        if (active) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to find that tracking link.');
          setData(null);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = inputCode.trim();
    if (!cleaned) return;
    // Allow pasting either a full tracking URL or just the token
    const maybeToken = cleaned.includes('/track/')
      ? cleaned.split('/track/').pop()?.split('?')[0] ?? cleaned
      : cleaned;
    navigate(`/track/${encodeURIComponent(maybeToken)}`);
  };

  const activeIdx = data ? getStepIndex(data.customerStatus.stage) : -1;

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
          <div className="row-between">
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
              {STAGE_STEPS.map((step, idx) => (
                <div
                  key={step.key}
                  className={`tracker-step${
                    idx < activeIdx || data.customerStatus.stage === 'done'
                      ? ' done'
                      : idx === activeIdx
                        ? ' current'
                        : ''
                  }`}
                >
                  {step.label}
                </div>
              ))}
            </div>
          )}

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

          {data.estimate && (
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
          )}

          <p className="xsmall soft">
            Exact Courtenay pickup instructions are shared only after your print passes quality inspection. Questions? <Link to="/policies">View our policies</Link>.
          </p>
        </div>
      )}
    </div>
  );
}
