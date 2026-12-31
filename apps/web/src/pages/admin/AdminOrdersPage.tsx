import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  LABOUR_TASK_LABELS,
  LABOUR_TASK_TYPES,
  PAYMENT_ENTRY_LABELS,
  PAYMENT_ENTRY_TYPES,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATE_LABELS,
  SPOOL_LOCATION_LABELS,
  formatCad,
  type LabourTaskType,
  type OrderStatus,
  type PaymentEntryType,
  type PaymentMethod,
} from '@cv3dp/core';
import { Link, useSearchParams } from 'react-router-dom';
import {
  api,
  type AdminOrderDetail,
  type AdminOrdersResponse,
  type AdminPrinterInfo,
  type OrderProfitabilityResponse,
} from '../../api/client.ts';
import { ColourSwatch } from '../../components/ColourSwatch.tsx';
import { IconClock, IconExternal, IconLayers, IconMapPin, IconSpool } from '../../components/Icons.tsx';
import { formatCustomerFilamentBreakdownText } from '../../utils/filamentBreakdownText.ts';

const ORDER_VIEWS: Array<{ key: string; label: string }> = [
  { key: 'active', label: 'Active' },
  { key: 'awaiting_deposit', label: 'Awaiting Deposit' },
  { key: 'awaiting_filament', label: 'Awaiting Filament' },
  { key: 'production', label: 'Production Queue' },
  { key: 'pickup', label: 'Ready for Pickup' },
  { key: 'overdue', label: 'Overdue Pickup' },
  { key: 'completed', label: 'Completed' },
  { key: 'all', label: 'All' },
];

const MANUAL_NOTIFY_OPTIONS = [
  { value: 'deposit_confirmed', label: 'Deposit Confirmed' },
  { value: 'filament_ordered', label: 'Filament Ordered' },
  { value: 'order_delayed', label: 'Order Delayed' },
  { value: 'ready_for_pickup', label: 'Ready for Pickup (includes address)' },
  { value: 'pickup_reminder', label: 'Pickup Reminder (includes address)' },
  { value: 'uncollected_reminder', label: 'Uncollected Follow-Up (includes address)' },
  { value: 'order_completed', label: 'Order Completed Thank You' },
] as const;

type ManualNotifyType = (typeof MANUAL_NOTIFY_OPTIONS)[number]['value'];

function getPaymentBadgeClass(state: string): string {
  if (state === 'paid_in_full') return 'badge-ok';
  if (state === 'deposit_paid') return 'badge-accent';
  if (state === 'refunded' || state === 'partially_refunded') return 'badge-danger';
  return 'badge-warn';
}

export function AdminOrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState(() => ORDER_VIEWS.find(v => v.key === searchParams.get('view'))?.key ?? 'active');
  const [search, setSearch] = useState('');
  const [ordersData, setOrdersData] = useState<AdminOrdersResponse | null>(null);
  const [printers, setPrinters] = useState<AdminPrinterInfo[]>([]);
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Payment form state
  const [payType, setPayType] = useState<PaymentEntryType>('deposit');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('interac_etransfer');
  const [payAmountDollars, setPayAmountDollars] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payPayer, setPayPayer] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payAutoReserve, setPayAutoReserve] = useState(true);
  const [markRefunded, setMarkRefunded] = useState(true);

  // Production / pickup fields
  const [printerId, setPrinterId] = useState<string>('');
  const [filamentEta, setFilamentEta] = useState('');
  const [pickupNotes, setPickupNotes] = useState('');
  const [pickupScheduledAt, setPickupScheduledAt] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [wastedGrams, setWastedGrams] = useState('');
  const [actualConsumedGrams, setActualConsumedGrams] = useState('');
  const [notifyCustomerOnTransition, setNotifyCustomerOnTransition] = useState(true);

  // Manual notification state
  const [notifyType, setNotifyType] = useState<ManualNotifyType>('pickup_reminder');
  const [notifyNote, setNotifyNote] = useState('');

  // Stage 6: Order profitability & quick labour log
  const [profitability, setProfitability] = useState<OrderProfitabilityResponse | null>(null);
  const [labourTask, setLabourTask] = useState<LabourTaskType>('finishing');
  const [labourMinutes, setLabourMinutes] = useState('15');
  const [loggingLabour, setLoggingLabour] = useState(false);
  const [togglingBreakdown, setTogglingBreakdown] = useState(false);
  const [copiedBreakdown, setCopiedBreakdown] = useState(false);

  const syncFormFromDetail = useCallback((d: AdminOrderDetail) => {
    setPrinterId(d.order.assignedPrinterId ? String(d.order.assignedPrinterId) : '');
    setFilamentEta(d.order.filamentSupplierEta ?? '');
    setPickupNotes(d.order.pickupNotes ?? '');
    setPickupScheduledAt(d.order.pickupScheduledAt ?? '');
    setWastedGrams('');
    setActualConsumedGrams('');
    setActionNote('');
    if (!d.paymentSummary.depositSatisfied && d.paymentSummary.depositRemainingCents > 0) {
      setPayType('deposit');
      setPayAmountDollars((d.paymentSummary.depositRemainingCents / 100).toFixed(2));
    } else if (d.paymentSummary.balanceDueCents > 0) {
      setPayType('final_balance');
      setPayAmountDollars((d.paymentSummary.balanceDueCents / 100).toFixed(2));
    } else {
      setPayAmountDollars('');
    }
    setPayPayer(d.order.customerName);
  }, []);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listOrders({ view, q: search.trim() || undefined });
      setOrdersData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  }, [view, search]);

  const loadDetail = useCallback(
    async (id: number, clearAlerts = true) => {
      if (clearAlerts) {
        setActionMsg(null);
        setActionErr(null);
      }
      try {
        const [res, profRes] = await Promise.all([
          api.getOrderDetail(id),
          api.getOrderProfitability(id).catch(() => null),
        ]);
        setDetail(res);
        setProfitability(profRes);
        syncFormFromDetail(res);
      } catch (err) {
        setActionErr(err instanceof Error ? err.message : 'Unable to load order details.');
      }
    },
    [syncFormFromDetail],
  );

  const handleLogOrderLabour = async () => {
    if (!detail) return;
    const mins = Number(labourMinutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    setLoggingLabour(true);
    setActionErr(null);
    try {
      await api.createLabour({
        quoteId: detail.order.id,
        workDate: new Date().toISOString().slice(0, 10),
        taskType: labourTask,
        minutes: mins,
      });
      setActionMsg(`Logged ${mins} min hands-on labour.`);
      const prof = await api.getOrderProfitability(detail.order.id);
      setProfitability(prof);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to log labour.');
    } finally {
      setLoggingLabour(false);
    }
  };

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    api
      .getPrinters()
      .then((res) => setPrinters(res.printers))
      .catch(() => {});
  }, []);

  const loadedOrderIdRef = useRef<number | null>(null);
  const selectedOrderParam = Number(searchParams.get('selected') || '0');
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>(() =>
    selectedOrderParam > 0 ? 'detail' : 'list',
  );

  useEffect(() => {
    if (Number.isInteger(selectedOrderParam) && selectedOrderParam > 0) {
      setMobilePane('detail');
      if (loadedOrderIdRef.current !== selectedOrderParam) {
        loadedOrderIdRef.current = selectedOrderParam;
        void loadDetail(selectedOrderParam);
      }
    }
  }, [selectedOrderParam, loadDetail]);

  const handleRecordPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    const dollars = Number.parseFloat(payAmountDollars);
    if (!Number.isFinite(dollars) || dollars <= 0) {
      setActionErr('Enter a positive payment amount in CAD.');
      return;
    }
    const amountCents = Math.round(dollars * 100);
    setBusy(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await api.recordOrderPayment(detail.order.id, {
        entryType: payType,
        method: payMethod,
        amountCents,
        referenceCode: payRef.trim(),
        payerName: payPayer.trim(),
        notes: payNotes.trim(),
        autoConfirmDeposit: true,
        autoReserveFilament: payAutoReserve,
        markRefunded: payType === 'refund' ? markRefunded : false,
      });
      const extra: string[] = [];
      if (res.reservationResult?.reservedCount) {
        extra.push(`reserved ${res.reservationResult.totalReservedGrams} g across ${res.reservationResult.reservedCount} spool(s)`);
      }
      if (res.reservationResult?.warnings?.length) {
        extra.push(`reservation notice: ${res.reservationResult.warnings.join(' ')}`);
      }
      if (res.notificationStatus) {
        extra.push(`email: ${res.notificationStatus}`);
      }
      setPayRef('');
      setPayNotes('');
      setActionMsg(
        `Recorded ${PAYMENT_ENTRY_LABELS[payType]} of ${formatCad(amountCents)}. Status: ${res.statusLabel}${extra.length ? ` (${extra.join('; ')})` : ''}.`,
      );
      await Promise.all([loadOrders(), loadDetail(detail.order.id, false)]);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to record payment.');
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async (
    toStatus: OrderStatus,
    extra?: { allowUnpaidBalance?: boolean; consumeReservations?: boolean; cancellationReason?: string },
  ) => {
    if (!detail) return;
    setBusy(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const wasted = Number.parseFloat(wastedGrams);
      const actualConsumed = Number.parseFloat(actualConsumedGrams);
      const res = await api.transitionOrder(detail.order.id, {
        toStatus,
        assignedPrinterId: printerId ? Number(printerId) : undefined,
        filamentSupplierEta: filamentEta.trim() || undefined,
        pickupNotes: pickupNotes.trim() || undefined,
        pickupScheduledAt: pickupScheduledAt.trim() || undefined,
        cancellationReason: extra?.cancellationReason ?? (toStatus === 'cancelled' ? actionNote.trim() : undefined),
        note: actionNote.trim() || undefined,
        consumeReservations: extra?.consumeReservations ?? (toStatus === 'ready_for_pickup'),
        actualConsumedGrams:
          toStatus === 'ready_for_pickup' && Number.isFinite(actualConsumed) && actualConsumed > 0
            ? actualConsumed
            : undefined,
        wastedGrams:
          toStatus === 'print_failed' && Number.isFinite(wasted) && wasted > 0 ? wasted : undefined,
        notifyCustomer: notifyCustomerOnTransition,
        allowUnpaidBalance: extra?.allowUnpaidBalance,
      });
      const details: string[] = [];
      if (res.notificationStatus) details.push(`email: ${res.notificationStatus}`);
      if (res.filamentSummary && 'consumedCount' in res.filamentSummary && Number(res.filamentSummary.consumedCount) > 0) {
        details.push(`consumed ${String(res.filamentSummary.totalConsumedGrams)} g from spool reservations`);
      }
      if (res.filamentSummary && 'releasedCount' in res.filamentSummary && Number(res.filamentSummary.releasedCount) > 0) {
        details.push(`released ${String(res.filamentSummary.releasedCount)} reservation(s)`);
      }
      setActionMsg(
        `Order moved to ${res.statusLabel}${details.length ? ` (${details.join('; ')})` : ''}.`,
      );
      await Promise.all([loadOrders(), loadDetail(detail.order.id, false)]);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Transition blocked.');
    } finally {
      setBusy(false);
    }
  };

  const handleReserveFilament = async () => {
    if (!detail) return;
    setBusy(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await api.reserveOrderFilament(detail.order.id, {});
      setActionMsg(
        res.reservedCount > 0
          ? `Reserved ${res.totalReservedGrams} g across ${res.reservedCount} spool(s).`
          : res.warnings.join(' ') || 'No spools reserved.',
      );
      await Promise.all([loadOrders(), loadDetail(detail.order.id, false)]);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not reserve filament.');
    } finally {
      setBusy(false);
    }
  };

  const handleManualNotify = async () => {
    if (!detail) return;
    setBusy(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await api.sendOrderNotification(detail.order.id, {
        eventType: notifyType,
        customNote: notifyNote.trim() || undefined,
        force: true,
      });
      setNotifyNote('');
      setActionMsg(`Notification (${notifyType.replace(/_/g, ' ')}) logged with status: ${res.status}.`);
      await loadDetail(detail.order.id, false);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Failed to send notification.');
    } finally {
      setBusy(false);
    }
  };

  const canMove = (target: OrderStatus) => detail?.order.allowedNextStatuses.includes(target) ?? false;
  const summary = ordersData?.summary;

  return (
    <div className="stack-lg">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h1>Orders &amp; Payments</h1>
          <p className="small muted">
            Confirm Interac e-Transfer deposits, run your print queue, consume spool reservations, and release Courtenay pickup addresses.
          </p>
        </div>
        <Link to="/admin/notifications" className="btn btn-secondary btn-sm">
          Notification Logs
        </Link>
      </div>

      {summary && (
        <div className="grid-4">
          <div className="panel kpi-card">
            <span className="xsmall muted">Awaiting Deposit</span>
            <div className="stat-value">{summary.awaitingDepositCount}</div>
          </div>
          <div className="panel kpi-card">
            <span className="xsmall muted">In Production</span>
            <div className="stat-value">{summary.inProductionCount}</div>
            <span className="xsmall soft">{summary.awaitingFilamentCount} awaiting filament</span>
          </div>
          <div className="panel kpi-card">
            <span className="xsmall muted">Ready for Pickup</span>
            <div className="stat-value">{summary.readyForPickupCount}</div>
            <span className="xsmall soft" style={{ color: summary.overduePickupCount > 0 ? 'var(--color-copper)' : undefined }}>
              {summary.overduePickupCount} overdue
            </span>
          </div>
          <div className="panel kpi-card">
            <span className="xsmall muted">Net Collected</span>
            <div className="stat-value" style={{ fontSize: 'clamp(1.2rem, 2vw, 1.55rem)' }}>
              {formatCad(summary.totalNetCollectedCents)}
            </div>
            <span className="xsmall soft mono">{formatCad(summary.outstandingBalanceCents)} balance due</span>
          </div>
        </div>
      )}

      <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <input
          id="admin-order-search"
          className="input"
          type="search"
          placeholder="Search order #, customer name, or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: '340px' }}
        />
      </div>

      <div className="chip-row">
        {ORDER_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            className={`chip${view === v.key ? ' active' : ''}`}
            onClick={() => setView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      {error && <div className="callout callout-danger small">{error}</div>}

      <div className={`admin-quotes-grid ${mobilePane === 'detail' ? 'mobile-pane-detail' : 'mobile-pane-list'}`}>
        <div className="stack-sm admin-list-pane">
          {loading ? (
            <p className="small muted">Loading orders...</p>
          ) : !ordersData || ordersData.orders.length === 0 ? (
            <div className="panel small muted">No orders in this filter yet.</div>
          ) : (
            ordersData.orders.map((o) => (
              <button
                key={o.id}
                type="button"
                data-order-number={o.quoteNumber}
                className={`quote-card${detail?.order.id === o.id ? ' selected' : ''}`}
                onClick={() => {
                  setMobilePane('detail');
                  if (detail?.order.id === o.id || loadedOrderIdRef.current === o.id) return;
                  loadedOrderIdRef.current = o.id;
                  setSearchParams({ selected: String(o.id) });
                  void loadDetail(o.id);
                }}
              >
                <div className="row-between" style={{ gap: '6px', flexWrap: 'wrap' }}>
                  <span className="mono small" style={{ fontWeight: 700 }}>{o.quoteNumber}</span>
                  <div className="row" style={{ gap: '4px', flexWrap: 'wrap' }}>
                    {o.isRush && <span className="badge badge-rush">Rush</span>}
                    {o.isOverduePickup && <span className="badge badge-danger">Overdue</span>}
                    <span className="badge badge-accent">{o.statusLabel}</span>
                  </div>
                </div>
                <div className="row-between small" style={{ gap: '6px' }}>
                  <span>{o.customerName}</span>
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {formatCad(o.paymentSummary.orderTotalCents)}
                  </span>
                </div>
                <div className="row-between xsmall soft" style={{ gap: '6px', flexWrap: 'wrap' }}>
                  <span className={`badge ${getPaymentBadgeClass(o.paymentSummary.paymentState)}`}>
                    {o.paymentStateLabel}
                  </span>
                  <span>
                    {o.printerName || 'Unassigned'}
                    {o.reservedGrams > 0 ? ` · ${o.reservedGrams} g held` : ''}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="admin-detail-pane">
          <button
            type="button"
            className="btn btn-secondary btn-sm mobile-back-btn"
            onClick={() => setMobilePane('list')}
          >
            ← Back to Orders
          </button>
          {!detail ? (
            <div className="panel small muted">Select an order to record payments, manage production, or release pickup instructions.</div>
          ) : (
            <div id="admin-order-detail" className="panel stack">
              <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <div className="xsmall mono soft">PRICING v{detail.order.pricingVersionNumber}</div>
                  <h2 className="mono">{detail.order.quoteNumber}</h2>
                </div>
                <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                  <span className={`badge ${getPaymentBadgeClass(detail.paymentSummary.paymentState)}`}>
                    {PAYMENT_STATE_LABELS[detail.paymentSummary.paymentState]}
                  </span>
                  <span className="badge badge-accent">{detail.order.statusLabel}</span>
                </div>
              </div>

              {actionMsg && <div className="callout callout-ok small">{actionMsg}</div>}
              {actionErr && <div className="callout callout-danger small">{actionErr}</div>}

              <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
                <Link to={`/admin/quotes?selected=${detail.order.id}`} className="btn btn-secondary btn-sm">
                  View Quote &amp; Files
                </Link>
                {detail.order.customerTrackingPath && (
                  <a
                    href={detail.order.customerTrackingPath}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-ghost btn-sm"
                  >
                    <IconExternal size={14} /> Customer Tracking Page
                  </a>
                )}
              </div>

              <ul className="spec-list">
                <li>
                  <span className="spec-label">Customer</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.order.customerName} ({detail.order.customerEmail})
                  </span>
                </li>
                <li>
                  <span className="spec-label">Materials</span>
                  <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                    {detail.order.materials
                      .map((m) => `${m.materialCode.replace(/_/g, ' ')}${m.colourName ? ` (${m.colourName})` : ''}`)
                      .join(', ')}
                  </span>
                </li>
                {detail.order.bcSupplyDate && (
                  <li>
                    <span className="spec-label">BC Supply-By Date</span>
                    <span className="spec-value">{new Date(detail.order.bcSupplyDate).toLocaleDateString('en-CA')}</span>
                  </li>
                )}
                {detail.order.pickupScheduledAt && (
                  <li>
                    <span className="spec-label">Requested Pickup</span>
                    <span className="spec-value" style={{ fontFamily: 'var(--font-sans)' }}>
                      {detail.order.pickupScheduledAt}
                    </span>
                  </li>
                )}
                {detail.order.pickupDeadlineAt && (
                  <li>
                    <span className="spec-label">Pickup Deadline</span>
                    <span className="spec-value">{new Date(detail.order.pickupDeadlineAt).toLocaleDateString('en-CA')}</span>
                  </li>
                )}
              </ul>

              {detail.order.approvedQuote && (
                <div
                  id="order-optional-breakdown-controls"
                  className="panel-subtle stack-xs"
                  style={{ padding: '10px 12px' }}
                >
                  <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className="xsmall" style={{ fontWeight: 700 }}>
                      Customer Filament Breakdown (Optional)
                    </span>
                    <span className={`badge ${detail.order.approvedQuote.showFilamentBreakdown ? 'badge-ok' : ''}`}>
                      {detail.order.approvedQuote.showFilamentBreakdown ? 'Shared on link' : 'Hidden (default)'}
                    </span>
                  </div>
                  <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      id="order-toggle-breakdown-btn"
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={togglingBreakdown}
                      onClick={async () => {
                        setTogglingBreakdown(true);
                        setActionErr(null);
                        try {
                          const next = !detail.order.approvedQuote?.showFilamentBreakdown;
                          await api.setQuoteBreakdownVisibility(detail.order.id, next);
                          await loadDetail(detail.order.id, false);
                          setActionMsg(
                            next
                              ? 'Detailed filament breakdown is now visible on the customer tracking link.'
                              : 'Detailed filament breakdown is now hidden from the customer link.',
                          );
                        } catch (err) {
                          setActionErr(
                            err instanceof Error ? err.message : 'Unable to update filament breakdown visibility.',
                          );
                        } finally {
                          setTogglingBreakdown(false);
                        }
                      }}
                    >
                      {togglingBreakdown
                        ? 'Updating...'
                        : detail.order.approvedQuote.showFilamentBreakdown
                          ? 'Hide Breakdown from Customer Link'
                          : 'Share Breakdown on Customer Link'}
                    </button>
                    <button
                      id="order-copy-breakdown-btn"
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        const text = formatCustomerFilamentBreakdownText(
                          detail.order.quoteNumber,
                          detail.order.approvedQuote!,
                        );
                        void navigator.clipboard?.writeText(text);
                        setCopiedBreakdown(true);
                        setTimeout(() => setCopiedBreakdown(false), 2200);
                      }}
                    >
                      {copiedBreakdown ? 'Breakdown Copied!' : 'Copy Breakdown Text'}
                    </button>
                  </div>
                </div>
              )}

              {/* Payment Ledger Section */}
              <div id="order-payments-section" className="panel-subtle stack-sm">
                <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                  <h3>Interac e-Transfer &amp; Payment Ledger</h3>
                  <span id="order-deposit-status" className={`badge ${detail.paymentSummary.depositSatisfied ? 'badge-ok' : 'badge-warn'}`}>
                    {detail.paymentSummary.depositSatisfied ? 'Deposit Satisfied' : 'Deposit Required'}
                  </span>
                </div>

                <div className="grid-3">
                  <div className="stack-sm" style={{ gap: '2px' }}>
                    <span className="xsmall soft">Order Total</span>
                    <strong className="mono">{formatCad(detail.paymentSummary.orderTotalCents)}</strong>
                  </div>
                  <div className="stack-sm" style={{ gap: '2px' }}>
                    <span className="xsmall soft">Net Collected</span>
                    <strong id="order-net-paid" className="mono">{formatCad(Math.max(0, detail.paymentSummary.netPaidCents))}</strong>
                  </div>
                  <div className="stack-sm" style={{ gap: '2px' }}>
                    <span className="xsmall soft">Balance Due</span>
                    <strong id="order-balance-due" className="mono">{formatCad(detail.paymentSummary.balanceDueCents)}</strong>
                  </div>
                </div>

                <form className="stack-sm" onSubmit={handleRecordPayment} style={{ paddingTop: '8px', borderTop: '1px solid var(--color-border)' }}>
                  <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setPayType('deposit');
                        const amt = detail.paymentSummary.depositRemainingCents || detail.paymentSummary.requiredDepositCents;
                        setPayAmountDollars((amt / 100).toFixed(2));
                      }}
                    >
                      Fill Deposit ({formatCad(detail.paymentSummary.depositRemainingCents || detail.paymentSummary.requiredDepositCents)})
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setPayType('final_balance');
                        setPayAmountDollars((detail.paymentSummary.balanceDueCents / 100).toFixed(2));
                      }}
                    >
                      Fill Remaining Balance ({formatCad(detail.paymentSummary.balanceDueCents)})
                    </button>
                  </div>

                  <div className="grid-3">
                    <div className="field">
                      <label htmlFor="pay-type">Entry Type</label>
                      <select
                        id="pay-type"
                        className="select"
                        value={payType}
                        onChange={(e) => setPayType(e.target.value as PaymentEntryType)}
                      >
                        {PAYMENT_ENTRY_TYPES.map((t) => (
                          <option key={t} value={t}>{PAYMENT_ENTRY_LABELS[t]}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="pay-method">Method</label>
                      <select
                        id="pay-method"
                        className="select"
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="pay-amount">Amount (CAD)</label>
                      <input
                        id="pay-amount"
                        className="input mono"
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder="0.00"
                        value={payAmountDollars}
                        onChange={(e) => setPayAmountDollars(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div className="grid-2">
                    <div className="field">
                      <label htmlFor="pay-ref">Interac / Receipt Ref #</label>
                      <input
                        id="pay-ref"
                        className="input mono"
                        placeholder="e.g. CA123456"
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="pay-payer">Sender / Payer Name</label>
                      <input
                        id="pay-payer"
                        className="input"
                        value={payPayer}
                        onChange={(e) => setPayPayer(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="pay-notes">Internal Note (optional)</label>
                    <input
                      id="pay-notes"
                      className="input"
                      placeholder="Verified in bank app..."
                      value={payNotes}
                      onChange={(e) => setPayNotes(e.target.value)}
                    />
                  </div>

                  {payType !== 'refund' ? (
                    <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
                      <input
                        id="pay-auto-reserve"
                        type="checkbox"
                        checked={payAutoReserve}
                        onChange={(e) => setPayAutoReserve(e.target.checked)}
                      />
                      <span className="small">Auto-reserve sliced filament spools when deposit confirms</span>
                    </label>
                  ) : (
                    <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
                      <input
                        type="checkbox"
                        checked={markRefunded}
                        onChange={(e) => setMarkRefunded(e.target.checked)}
                      />
                      <span className="small">Mark order Refunded &amp; release spool holds if net collected hits $0.00</span>
                    </label>
                  )}

                  <button
                    id="pay-submit-btn"
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                  >
                    {busy ? 'Saving...' : payType === 'refund' ? 'Record Refund' : 'Confirm & Record Payment'}
                  </button>
                </form>

                {detail.payments.length > 0 && (
                  <div className="stack-sm" style={{ paddingTop: '8px', borderTop: '1px solid var(--color-border)' }}>
                    <div className="xsmall soft" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                      Ledger Entries
                    </div>
                    {detail.payments.map((p) => (
                      <div key={p.id} className="row-between xsmall" style={{ flexWrap: 'wrap', gap: '6px' }}>
                        <span>
                          <strong>{p.entryLabel}</strong> · {p.methodLabel}
                          {p.referenceCode ? ` · Ref ${p.referenceCode}` : ''}
                          {p.payerName ? ` · ${p.payerName}` : ''}
                        </span>
                        <span className="mono">
                          {p.entryType === 'refund' ? '-' : ''}
                          {formatCad(p.amountCents)} ({new Date(p.receivedAt).toLocaleDateString('en-CA')})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Production Queue & Quick Transition Actions */}
              <div className="panel-subtle stack-sm">
                <div className="row" style={{ gap: '6px', alignItems: 'center' }}>
                  <IconLayers size={16} />
                  <h3>Production &amp; Pickup Actions</h3>
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="order-printer-select">Assigned Printer</label>
                    <select
                      id="order-printer-select"
                      className="select"
                      value={printerId}
                      onChange={(e) => setPrinterId(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {printers.map((p) => (
                        <option key={p.id} value={String(p.id)}>{p.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="order-filament-eta">Filament Supplier ETA</label>
                    <input
                      id="order-filament-eta"
                      className="input"
                      placeholder="e.g. Jan 4, 2027"
                      value={filamentEta}
                      onChange={(e) => setFilamentEta(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="order-pickup-notes">Pickup Notes (shared at Ready)</label>
                    <input
                      id="order-pickup-notes"
                      className="input"
                      placeholder="Ring doorbell or text on arrival"
                      value={pickupNotes}
                      onChange={(e) => setPickupNotes(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="order-pickup-scheduled">Scheduled Pickup Window</label>
                    <input
                      id="order-pickup-scheduled"
                      className="input"
                      placeholder="e.g. Sat 2–4 PM"
                      value={pickupScheduledAt}
                      onChange={(e) => setPickupScheduledAt(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="order-actual-consumed-grams">Actual Grams Used (optional at Ready)</label>
                    <input
                      id="order-actual-consumed-grams"
                      className="input mono"
                      type="number"
                      step="0.1"
                      min="0"
                      placeholder="Reserved est."
                      value={actualConsumedGrams}
                      onChange={(e) => setActualConsumedGrams(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="order-wasted-grams">Failed Print Waste (g)</label>
                    <input
                      id="order-wasted-grams"
                      className="input mono"
                      type="number"
                      step="0.1"
                      min="0"
                      placeholder="Optional on fail"
                      value={wastedGrams}
                      onChange={(e) => setWastedGrams(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="order-action-note">Status / Cancellation Note</label>
                  <input
                    id="order-action-note"
                    className="input"
                    placeholder="Optional note saved to order timeline"
                    value={actionNote}
                    onChange={(e) => setActionNote(e.target.value)}
                  />
                </div>

                <label className="checkbox-row" style={{ minHeight: 'auto', padding: 0 }}>
                  <input
                    type="checkbox"
                    checked={notifyCustomerOnTransition}
                    onChange={(e) => setNotifyCustomerOnTransition(e.target.checked)}
                  />
                  <span className="small">Send customer email update on key transitions (Filament Ordered, Ready, Completed)</span>
                </label>

                <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
                  {detail.order.status === 'deposit_received' && canMove('ready_to_print') && (
                    <button id="order-action-queue" type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTransition('ready_to_print')}>
                      Queue Ready to Print
                    </button>
                  )}
                  {canMove('awaiting_filament_purchase') && (
                    <button id="order-action-filament-needed" type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleTransition('awaiting_filament_purchase')}>
                      Awaiting Filament
                    </button>
                  )}
                  {canMove('filament_ordered') && (
                    <button id="order-action-filament-ordered" type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleTransition('filament_ordered')}>
                      Mark Filament Ordered
                    </button>
                  )}
                  {canMove('awaiting_filament_delivery') && (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleTransition('awaiting_filament_delivery')}>
                      Awaiting Delivery
                    </button>
                  )}
                  {detail.order.status === 'awaiting_filament_delivery' && canMove('ready_to_print') && (
                    <button id="order-action-queue" type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTransition('ready_to_print')}>
                      Filament Arrived → Ready to Print
                    </button>
                  )}
                  {canMove('printing') && (
                    <button id="order-action-start-print" type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTransition('printing')}>
                      Start Printing
                    </button>
                  )}
                  {canMove('reprinting') && (
                    <button id="order-action-reprint" type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTransition('reprinting')}>
                      Start Reprint
                    </button>
                  )}
                  {canMove('quality_inspection') && (
                    <button id="order-action-inspect" type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTransition('quality_inspection')}>
                      Quality Inspection
                    </button>
                  )}
                  {canMove('ready_for_pickup') && (
                    <button id="order-action-ready-pickup" type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTransition('ready_for_pickup')}>
                      <IconMapPin size={14} /> Ready for Pickup (Share Address)
                    </button>
                  )}
                  {canMove('pickup_scheduled') && (
                    <button id="order-action-schedule-pickup" type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleTransition('pickup_scheduled')}>
                      Mark Pickup Scheduled
                    </button>
                  )}
                  {canMove('completed') && (
                    <button id="order-action-complete" type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleTransition('completed')}>
                      Complete Order
                    </button>
                  )}
                </div>

                {(canMove('print_failed') || canMove('uncollected') || canMove('cancelled')) && (
                  <details className="order-exceptions">
                    <summary>Exception actions (fail print / uncollected / cancel)</summary>
                    <div className="row" style={{ gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                      {canMove('print_failed') && (
                        <button id="order-action-fail-print" type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleTransition('print_failed')}>
                          Mark Print Failed
                        </button>
                      )}
                      {canMove('uncollected') && (
                        <button id="order-action-uncollected" type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleTransition('uncollected')}>
                          Mark Uncollected
                        </button>
                      )}
                      {canMove('cancelled') && (
                        <button id="order-action-cancel" type="button" className="btn btn-danger-outline btn-sm" disabled={busy} onClick={() => void handleTransition('cancelled')}>
                          Cancel Order
                        </button>
                      )}
                    </div>
                  </details>
                )}

                {detail.order.status === 'ready_for_pickup' || detail.order.status === 'pickup_scheduled' || detail.order.status === 'uncollected' ? (
                  <p className="xsmall muted">
                    Private pickup address currently shared with customer: <strong className="mono">{detail.order.privatePickupAddress}</strong>
                  </p>
                ) : null}
              </div>

              {/* Spool Reservations */}
              <div className="panel-subtle stack-sm">
                <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                  <div className="row" style={{ gap: '6px', alignItems: 'center' }}>
                    <IconSpool size={16} />
                    <h3>Filament Reservations ({detail.reservations.length})</h3>
                  </div>
                  <button
                    id="order-reserve-btn"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => void handleReserveFilament()}
                  >
                    Reserve Filament
                  </button>
                </div>
                {detail.reservations.length === 0 ? (
                  <p className="xsmall muted">No spool reservations attached to this order yet.</p>
                ) : (
                  detail.reservations.map((r) => (
                    <div key={r.id} className="row-between xsmall" style={{ flexWrap: 'wrap', gap: '6px' }}>
                      <span className="row" style={{ gap: '6px' }}>
                        <ColourSwatch hex={r.swatchHex || '#94a3b8'} size={16} />
                        <span className="mono" style={{ fontWeight: 600 }}>{r.spoolCode}</span>
                        <span className="muted">{r.colourName} · {SPOOL_LOCATION_LABELS[r.location as keyof typeof SPOOL_LOCATION_LABELS] ?? r.location}</span>
                      </span>
                      <span className="row" style={{ gap: '6px' }}>
                        <span className="mono">{r.reservedGrams} g</span>
                        <span className={`badge ${r.status === 'active' ? 'badge-accent' : r.status === 'consumed' ? 'badge-ok' : ''}`}>
                          {r.status}
                        </span>
                      </span>
                    </div>
                  ))
                )}
              </div>

              {/* Manual Notification Sender */}
              <div className="panel-subtle stack-sm">
                <div className="row" style={{ gap: '6px', alignItems: 'center' }}>
                  <IconClock size={16} />
                  <h3>Send Customer Email Update</h3>
                </div>
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="order-notify-type">Template</label>
                    <select
                      id="order-notify-type"
                      className="select"
                      value={notifyType}
                      onChange={(e) => setNotifyType(e.target.value as ManualNotifyType)}
                    >
                      {MANUAL_NOTIFY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="order-notify-note">Optional Custom Note</label>
                    <input
                      id="order-notify-note"
                      className="input"
                      placeholder="Short note appended to template"
                      value={notifyNote}
                      onChange={(e) => setNotifyNote(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <button
                    id="order-notify-btn"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => void handleManualNotify()}
                  >
                    Send Update Email
                  </button>
                </div>
                {detail.notifications.length > 0 && (
                  <div className="stack-sm" style={{ gap: '4px', paddingTop: '6px', borderTop: '1px solid var(--color-border)' }}>
                    {detail.notifications.slice(0, 5).map((n) => (
                      <div key={n.id} className="row-between xsmall muted" style={{ flexWrap: 'wrap', gap: '4px' }}>
                        <span>{n.eventType} ({n.channel})</span>
                        <span className={`badge ${n.status === 'sent' ? 'badge-ok' : n.status === 'failed' ? 'badge-danger' : ''}`}>
                          {n.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Stage 6: Order Profitability & Quick Labour */}
              {profitability && (
                <div id="order-profitability-card" className="panel-subtle stack-sm">
                  <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                    <h3>Order Profitability (Owner-Only)</h3>
                    <Link to="/admin/reports" className="xsmall">Full Reports →</Link>
                  </div>
                  <div className="finance-grid">
                    <div className="workbench-plate" style={{ padding: '10px 12px', gap: '3px' }}>
                      <div className="xsmall soft" style={{ fontWeight: 700 }}>Estimated (with contingency)</div>
                      <div className="profit-row"><span>Material / Elec. / Dep.</span><span className="mono">{formatCad(profitability.estimated.filamentRetailCostCents + profitability.estimated.electricityCostCents + profitability.estimated.depreciationCostCents)}</span></div>
                      <div className="profit-row"><span>Failure Contingency</span><span className="mono">{formatCad(profitability.estimated.failedPrintContingencyCents)}</span></div>
                      <div className="profit-row total"><span>Est. Economic Profit</span><span className="mono">{formatCad(profitability.estimated.estimatedEconomicProfitCents)}</span></div>
                    </div>
                    <div className="workbench-plate" style={{ padding: '10px 12px', gap: '3px' }}>
                      <div className="xsmall soft" style={{ fontWeight: 700 }}>Realized (no contingency)</div>
                      <div className="profit-row"><span>Used / Waste</span><span className="mono">{profitability.consumedGrams} g / {profitability.wastedGrams} g</span></div>
                      <div className="profit-row"><span>Logged Labour</span><span className="mono">{profitability.realized.labourMinutes} min ({formatCad(profitability.realized.labourCostCents)})</span></div>
                      <div className="profit-row total"><span>Economic Profit</span><span className="mono">{formatCad(profitability.realized.economicProfitCents)}</span></div>
                    </div>
                  </div>
                  <div className="row" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div className="field" style={{ flex: '1 1 140px' }}>
                      <label htmlFor="order-labour-task">Task</label>
                      <select
                        id="order-labour-task"
                        className="select"
                        value={labourTask}
                        onChange={(e) => setLabourTask(e.target.value as LabourTaskType)}
                      >
                        {LABOUR_TASK_TYPES.map((t) => (
                          <option key={t} value={t}>{LABOUR_TASK_LABELS[t]}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field" style={{ width: '90px' }}>
                      <label htmlFor="order-labour-minutes">Minutes</label>
                      <input
                        id="order-labour-minutes"
                        className="input mono"
                        type="number"
                        min="1"
                        value={labourMinutes}
                        onChange={(e) => setLabourMinutes(e.target.value)}
                      />
                    </div>
                    <button
                      id="order-labour-log-btn"
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={loggingLabour}
                      onClick={() => void handleLogOrderLabour()}
                    >
                      {loggingLabour ? 'Saving...' : 'Log Labour'}
                    </button>
                  </div>
                </div>
              )}

              {/* Order Timeline */}
              {detail.events.length > 0 && (
                <div className="stack-sm">
                  <div className="xsmall soft" style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                    Full Order History
                  </div>
                  {detail.events.map((ev) => (
                    <div key={ev.id} className="xsmall muted row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                      <span>
                        <strong>{ev.toStatus}</strong>
                        {ev.note ? ` — ${ev.note}` : ''}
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
