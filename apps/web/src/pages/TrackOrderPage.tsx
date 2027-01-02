import { FilamentComparison } from '../components/FilamentComparison.tsx';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PAYMENT_STATE_LABELS, formatCad, formatDuration } from '@cv3dp/core';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type TrackedQuoteResponse } from '../api/client.ts';
import { IconCheck, IconClock, IconMapPin } from '../components/Icons.tsx';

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
  const [copyStatus, setCopyStatus] = useState("Copy reference");
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedAddress, setCopiedAddress] = useState(false);

  const [pickupWindow, setPickupWindow] = useState('');
  const [pickupNote, setPickupNote] = useState('');
  const [pickupSaving, setPickupSaving] = useState(false);
  const [pickupMsg, setPickupMsg] = useState<string | null>(null);
  const [pickupErr, setPickupErr] = useState<string | null>(null);

  const loadTracked = useCallback((tk: string) => {
    setLoading(true);
    setError(null);
    return api
      .getTrackedQuote(tk)
      .then((res) => {
        setData(res);
        if (res.pickupDetails?.scheduledAt) {
          setPickupWindow(res.pickupDetails.scheduledAt);
        }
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
    if (!token || !data?.approvedAt || !acceptTerms) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      await api.acceptQuote(token, {
        approvedAt: data.approvedAt,
        acceptedTerms: true,
        customerNote: acceptNote.trim() || undefined,
      });
      await loadTracked(token);
    } catch (err) {
      setAcceptTerms(false);
      setAcceptError(err instanceof Error ? err.message : 'Unable to accept quote.');
    } finally {
      setAccepting(false);
    }
  };

  const handlePickupRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !pickupWindow.trim()) return;
    setPickupSaving(true);
    setPickupErr(null);
    setPickupMsg(null);
    try {
      await api.requestPickupWindow(token, {
        preferredWindow: pickupWindow.trim(),
        note: pickupNote.trim() || undefined,
      });
      setPickupMsg('Preferred pickup window sent! We will confirm if any adjustment is needed.');
      setPickupNote('');
      await loadTracked(token);
    } catch (err) {
      setPickupErr(err instanceof Error ? err.message : 'Could not save pickup window.');
    } finally {
      setPickupSaving(false);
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

          <div
            id="track-next-step"
            className={`callout small ${
              data.status === 'ready_for_pickup' || data.status === 'pickup_scheduled' || data.status === 'completed'
                ? 'callout-ok'
                : data.status === 'quote_sent' ||
                    data.status === 'awaiting_customer_acceptance' ||
                    data.status === 'awaiting_deposit'
                  ? 'callout-warn'
                  : 'callout-info'
            }`}
          >
            <strong>Your Next Step:</strong>{' '}
            {(() => {
              switch (data.status) {
                case 'quote_requested':
                case 'awaiting_review':
                case 'awaiting_slicing':
                case 'quote_prepared':
                  return 'No action needed right now — we will review your print data and update this page with your confirmed quote.';
                case 'quote_sent':
                case 'awaiting_customer_acceptance':
                  return 'Scroll down to review your confirmed CAD quote and accept it to unlock Interac e-Transfer deposit instructions.';
                case 'awaiting_deposit':
                  return 'Send your Interac e-Transfer deposit using the reference code below. Printing begins once we confirm receipt.';
                case 'awaiting_filament_purchase':
                case 'filament_ordered':
                case 'awaiting_filament_delivery':
                  return 'We are sourcing your special-order filament. Check back here for arrival updates.';
                case 'deposit_received':
                case 'ready_to_print':
                case 'printing':
                case 'reprinting':
                case 'print_failed':
                case 'quality_inspection':
                  return 'No action needed — your print is queued, printing, or being inspected in Courtenay.';
                case 'ready_for_pickup':
                case 'pickup_scheduled':
                  return 'Your print is ready! Review the pickup address below and request a pickup window.';
                case 'completed':
                  return 'All done — thanks for supporting a local Comox Valley studio!';
                case 'cancelled':
                case 'refunded':
                  return 'This request is closed. Reach out anytime if you want to start a new quote.';
                default:
                  return 'Bookmark this page to check updates anytime — no account required.';
              }
            })()}
          </div>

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

          {/* Filament Supplier ETA Banner */}
          {data.filamentSupplierEta && (
            <div className="callout callout-info small row" style={{ gap: '8px', alignItems: 'center' }}>
              <IconClock size={16} />
              <span>
                <strong>Special-order filament ETA:</strong> {data.filamentSupplierEta}
              </span>
            </div>
          )}

          {/* Privacy-Gated Pickup Instructions (rendered ONLY when server releases pickupDetails) */}
          {data.pickupDetails && (
            <div id="pickup-instructions-card" className="panel-subtle stack-sm" style={{ border: '1.5px solid var(--color-accent)', background: 'var(--color-accent-soft)' }}>
              <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                <div className="row" style={{ gap: '8px', alignItems: 'center' }}>
                  <IconMapPin size={18} />
                  <h3>Ready for Local Pickup — Courtenay, BC</h3>
                </div>
                <span className="badge badge-ok">Address Released</span>
              </div>

              <div className="summary-lines" style={{ margin: '4px 0' }}>
                <div className="summary-line" style={{ flexWrap: 'wrap', gap: '8px' }}>
                  <span>Pickup Address</span>
                  <span className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                    <strong id="pickup-address-value" className="mono">{data.pickupDetails.address}</strong>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ minHeight: '28px', padding: '0 8px' }}
                      onClick={() => {
                        void navigator.clipboard?.writeText(data.pickupDetails!.address);
                        setCopiedAddress(true);
                        setTimeout(() => setCopiedAddress(false), 2000);
                      }}
                    >
                      {copiedAddress ? 'Copied' : 'Copy'}
                    </button>
                  </span>
                </div>
                {data.pickupDetails.deadlineAt && (
                  <div className="summary-line small">
                    <span>Pickup Deadline</span>
                    <strong className="mono">
                      {new Date(data.pickupDetails.deadlineAt).toLocaleDateString('en-CA')}
                    </strong>
                  </div>
                )}
                {data.pickupDetails.scheduledAt && (
                  <div className="summary-line small">
                    <span>Scheduled Window</span>
                    <strong>{data.pickupDetails.scheduledAt}</strong>
                  </div>
                )}
                <div className="summary-line small">
                  <span>Remaining Balance Due</span>
                  <strong className="mono">{formatCad(data.pickupDetails.balanceDueCents)}</strong>
                </div>
                {data.pickupDetails.interacEmail && data.pickupDetails.balanceDueCents > 0 && (
                  <div className="summary-line small">
                    <span>Pay Balance via e-Transfer</span>
                    <span className="mono">{data.pickupDetails.interacEmail} ({data.pickupDetails.reference})</span>
                  </div>
                )}
              </div>

              {data.pickupDetails.pickupNotes && (
                <p className="small" style={{ whiteSpace: 'pre-line' }}>
                  <strong>Pickup notes:</strong> {data.pickupDetails.pickupNotes}
                </p>
              )}

              <form className="stack-sm" style={{ marginTop: '6px' }} onSubmit={handlePickupRequest}>
                <div className="field">
                  <label htmlFor="pickup-window-input">Request / Update Preferred Pickup Window</label>
                  <input
                    id="pickup-window-input"
                    className="input"
                    placeholder="e.g. Saturday 2:00 PM – 4:00 PM"
                    value={pickupWindow}
                    onChange={(e) => setPickupWindow(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="pickup-note-input">Optional Note for Pickup</label>
                  <input
                    id="pickup-note-input"
                    className="input"
                    placeholder="e.g. Paying cash / arriving by bike / call on arrival"
                    value={pickupNote}
                    onChange={(e) => setPickupNote(e.target.value)}
                  />
                </div>
                {pickupMsg && <div id="pickup-request-msg" className="callout callout-ok small">{pickupMsg}</div>}
                {pickupErr && <div className="callout callout-danger small">{pickupErr}</div>}
                <button
                  id="pickup-request-btn"
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={pickupSaving || !pickupWindow.trim()}
                >
                  {pickupSaving ? 'Sending...' : 'Request Pickup Window'}
                </button>
              </form>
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
                <div className="summary-line" style={{ flexWrap: 'wrap', gap: '6px' }}>
                  <span>Send e-Transfer To</span>
                  <span className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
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
                  <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(data.depositInstructions!.reference);
                      setCopyStatus('Copied');
                    } catch {
                      setCopyStatus('Select the reference to copy');
                    }
                    setTimeout(() => setCopyStatus('Copy reference'), 2500);
                  }}>{copyStatus}</button>
                </div>
              </div>
              <p className="xsmall muted">
                Production begins once we manually confirm receipt of your deposit. Your exact Courtenay pickup address is shared only after your print passes quality inspection.
              </p>
            </div>
          )}

          {/* Customer Payment Summary */}
          {data.acceptedAt && data.paymentSummary && (
            <div id="customer-payment-summary" className="panel-subtle stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                <strong className="small">Payment Status</strong>
                <span className={`badge ${data.paymentSummary.paymentState === 'paid_in_full' ? 'badge-ok' : data.paymentSummary.depositSatisfied ? 'badge-accent' : 'badge-warn'}`}>
                  {PAYMENT_STATE_LABELS[data.paymentSummary.paymentState]}
                </span>
              </div>
              <div className="summary-lines" style={{ margin: '4px 0' }}>
                <div className="summary-line small">
                  <span>Order Total</span>
                  <span className="mono">{formatCad(data.paymentSummary.orderTotalCents)}</span>
                </div>
                <div className="summary-line small">
                  <span>Verified Paid (net)</span>
                  <strong className="mono">{formatCad(Math.max(0, data.paymentSummary.netPaidCents))}</strong>
                </div>
                <div className="summary-line small">
                  <span>Remaining Balance</span>
                  <strong className="mono">{formatCad(data.paymentSummary.balanceDueCents)}</strong>
                </div>
              </div>
              {data.paymentHistory && data.paymentHistory.length > 0 && (
                <div className="stack-sm" style={{ gap: '4px', paddingTop: '6px', borderTop: '1px solid var(--color-border)' }}>
                  <div className="xsmall soft" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                    Recorded Payments
                  </div>
                  {data.paymentHistory.map((p) => (
                    <div key={p.id} className="row-between xsmall muted" style={{ flexWrap: 'wrap', gap: '6px' }}>
                      <span>
                        {p.entryLabel} · {p.methodLabel}
                        {p.referenceCode ? ` (Ref ${p.referenceCode})` : ''}
                      </span>
                      <span className="mono">
                        {p.entryType === 'refund' ? '-' : ''}
                        {formatCad(p.amountCents)} · {new Date(p.receivedAt).toLocaleDateString('en-CA')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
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
                  {data.acceptedAt ? 'Accepted' : data.approvedQuote.bambuStudioReviewed === true ? 'Reviewed in Bambu Studio' : 'Reviewed quote'}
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
                    <span>Special-order filament &amp; handling</span>
                    <span className="mono">{formatCad(data.approvedQuote.specialOrderSurchargeCents)}</span>
                  </div>
                )}
                {data.approvedQuote.discountCents > 0 && (
                  <div className="summary-line small">
                    <span>
                      Discount{data.approvedQuote.promoCode ? ` (${data.approvedQuote.promoCode})` : ''}
                    </span>
                    <span className="mono">-{formatCad(data.approvedQuote.discountCents)}</span>
                  </div>
                )}
                {(data.approvedQuote.manualAdjustmentCents ?? 0) !== 0 && (
                  <div id="track-manual-adjustment-line" className="summary-line small">
                    <span>
                      Price adjustment
                      {data.approvedQuote.manualAdjustmentReason
                        ? ` (${data.approvedQuote.manualAdjustmentReason})`
                        : ''}
                    </span>
                    <span className="mono">
                      {(data.approvedQuote.manualAdjustmentCents ?? 0) > 0 ? '+' : ''}
                      {formatCad(data.approvedQuote.manualAdjustmentCents ?? 0)}
                    </span>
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

              {data.approvedQuote.showFilamentBreakdown && data.approvedQuote.filamentLines.length > 0 && (
                <div
                  id="customer-filament-breakdown"
                  className="workbench-plate stack-xs"
                  style={{ padding: '10px 12px', gap: '6px' }}
                >
                  <div className="row-between filament-compare-actions">
                    <strong className="xsmall" style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Detailed Filament Breakdown (Shared on Request)
                    </strong>
                    <FilamentComparison />
                  </div>
                  {data.approvedQuote.filamentLines.map((fl, idx) => {
                    const sub: string[] = [];
                    if (fl.breakdown?.modelGrams) sub.push(`model ${fl.breakdown.modelGrams} g`);
                    if (fl.breakdown?.supportGrams) sub.push(`supports ${fl.breakdown.supportGrams} g`);
                    if (fl.breakdown?.supportInterfaceGrams) {
                      sub.push(`support interface ${fl.breakdown.supportInterfaceGrams} g`);
                    }
                    if (fl.breakdown?.flushedGrams) sub.push(`flush/purge ${fl.breakdown.flushedGrams} g`);
                    if (fl.breakdown?.primeTowerGrams) sub.push(`prime tower ${fl.breakdown.primeTowerGrams} g`);
                    if (fl.breakdown?.brimGrams) sub.push(`brim ${fl.breakdown.brimGrams} g`);
                    if (fl.breakdown?.otherGrams) sub.push(`other ${fl.breakdown.otherGrams} g`);
                    return (
                      <div key={idx} className="stack-xs" style={{ gap: '2px' }}>
                        <div className="row-between xsmall" style={{ gap: '8px', flexWrap: 'wrap' }}>
                          <span>
                            {data.approvedQuote!.filamentLines.length > 1 ? `${fl.plateName} · ` : ''}
                            <strong>{fl.materialName}</strong>
                            {fl.colourName ? ` (${fl.colourName})` : ''}
                          </span>
                          <span className="mono">
                            {fl.effectiveGrams} g · {formatCad(fl.costCents)}
                          </span>
                        </div>
                        {sub.length > 0 && (
                          <div className="xsmall soft" style={{ paddingLeft: '6px' }}>
                            Includes: {sub.join(' · ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="xsmall muted">
                Estimated turnaround: <strong>{data.approvedQuote.turnaroundMinDays}–{data.approvedQuote.turnaroundMaxDays} business days</strong>
                {data.quoteExpiresAt && !data.acceptedAt && (
                  <> · Quote valid until <strong>{new Date(data.quoteExpiresAt).toLocaleDateString('en-CA')}</strong></>
                )}
              </div>

              {data.approvedQuote.specialOrderLines.length > 0 && (
                <p className="xsmall muted">
                  {data.approvedQuote.specialOrderLines.some(line => line.handlingCents) &&
                    `Includes ${formatCad(data.approvedQuote.specialOrderLines.reduce((n, line) => n + (line.handlingCents ?? 0), 0))} for ordering and handling. `}
                  Any unused filament from special-order spools remains Comox Valley 3D Printing studio property unless otherwise agreed.
                </p>
              )}

              {data.approvedQuote.publicNote && (
                <div className="callout xsmall">{data.approvedQuote.publicNote}</div>
              )}

              {canAccept && !quoteExpired && (
                <form className="stack-sm" style={{ marginTop: '8px' }} onSubmit={handleAccept}>
                  {data.bcDisclosure && (
                    <div id="bc-disclosure-box" className="callout callout-info xsmall stack-sm" style={{ gap: '4px' }}>
                      <strong>BC Distance Sales Disclosure (Summary)</strong>
                      <span>
                        Supplier: {data.bcDisclosure.businessName} ({data.bcDisclosure.contactEmail}) · Local pickup in {data.bcDisclosure.publicPickupArea} (no shipping).
                      </span>
                      <span>
                        Total: <strong>{formatCad(data.bcDisclosure.totalCents)} CAD</strong> · Deposit: <strong>{formatCad(data.bcDisclosure.depositCents)}</strong> · Balance at pickup: <strong>{formatCad(data.bcDisclosure.balanceCents)}</strong>.
                      </span>
                      <span>
                        Estimated supply-by date: <strong>{new Date(data.bcDisclosure.bcSupplyDate).toLocaleDateString('en-CA')}</strong> · Pickup deadline: {data.bcDisclosure.pickupDeadlineDays} days after ready notice.
                      </span>
                      <span>{data.bcDisclosure.cancellationSummary}</span>
                    </div>
                  )}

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
            <li className="filament-compare-tracking">
              <FilamentComparison />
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

          {data.customerTimeline && data.customerTimeline.length > 0 && (
            <div className="stack-sm" id="customer-timeline">
              <div className="xsmall muted" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                Order Updates
              </div>
              {data.customerTimeline.map((item, idx) => (
                <div key={`${item.stage}-${idx}`} className="row-between xsmall muted" style={{ gap: '8px' }}>
                  <span className="row" style={{ gap: '6px' }}>
                    <IconCheck size={13} />
                    <strong>{item.label}</strong>
                  </span>
                  <span className="mono">{new Date(item.createdAt).toLocaleDateString('en-CA')}</span>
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
