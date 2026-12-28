import type { OrderStatus } from './order-state.ts';

export const PAYMENT_ENTRY_TYPES = [
  'deposit',
  'partial_payment',
  'final_balance',
  'refund',
] as const;

export type PaymentEntryType = (typeof PAYMENT_ENTRY_TYPES)[number];

export const PAYMENT_ENTRY_LABELS: Record<PaymentEntryType, string> = {
  deposit: 'Deposit',
  partial_payment: 'Partial Payment',
  final_balance: 'Final Balance',
  refund: 'Refund',
};

export const PAYMENT_METHODS = [
  'interac_etransfer',
  'cash_pickup',
  'other',
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  interac_etransfer: 'Interac e-Transfer',
  cash_pickup: 'Cash at Pickup',
  other: 'Other',
};

export const PICKUP_ADDRESS_RELEASE_STATUSES = [
  'ready_for_pickup',
  'pickup_scheduled',
  'uncollected',
] as const;

const PICKUP_RELEASE_SET: ReadonlySet<OrderStatus> = new Set<OrderStatus>(
  PICKUP_ADDRESS_RELEASE_STATUSES,
);

/**
 * Strict privacy gate: private residential pickup address is released ONLY
 * after the required deposit is satisfied AND the order is ready for pickup,
 * scheduled for pickup, or awaiting uncollected follow-up.
 */
export function shouldReleasePickupAddress(
  status: OrderStatus,
  depositSatisfied: boolean,
): boolean {
  return depositSatisfied && PICKUP_RELEASE_SET.has(status);
}

export interface PaymentLedgerEntry {
  entryType: PaymentEntryType;
  amountCents: number;
}

export type PaymentState =
  | 'unpaid'
  | 'partial_deposit'
  | 'deposit_paid'
  | 'paid_in_full'
  | 'partially_refunded'
  | 'refunded';

export interface PaymentSummary {
  orderTotalCents: number;
  requiredDepositCents: number;
  grossPaidCents: number;
  refundedCents: number;
  netPaidCents: number;
  depositSatisfied: boolean;
  depositRemainingCents: number;
  balanceDueCents: number;
  overpaidCents: number;
  paymentState: PaymentState;
}

export function computePaymentSummary(
  orderTotalCents: number,
  requiredDepositCents: number,
  entries: PaymentLedgerEntry[],
): PaymentSummary {
  const total = Math.max(0, Math.round(orderTotalCents));
  const reqDeposit = Math.min(total, Math.max(0, Math.round(requiredDepositCents)));

  let grossPaidCents = 0;
  let refundedCents = 0;

  for (const entry of entries) {
    const amt = Math.max(0, Math.round(entry.amountCents));
    if (entry.entryType === 'refund') {
      refundedCents += amt;
    } else {
      grossPaidCents += amt;
    }
  }

  const netPaidCents = grossPaidCents - refundedCents;
  const effectiveNet = Math.max(0, netPaidCents);
  const depositSatisfied = reqDeposit <= 0 ? true : effectiveNet >= reqDeposit;
  const depositRemainingCents = Math.max(0, reqDeposit - effectiveNet);
  const balanceDueCents = Math.max(0, total - effectiveNet);
  const overpaidCents = Math.max(0, effectiveNet - total);

  let paymentState: PaymentState;
  if (grossPaidCents > 0 && netPaidCents <= 0) {
    paymentState = 'refunded';
  } else if (refundedCents > 0 && netPaidCents > 0 && balanceDueCents > 0) {
    paymentState = 'partially_refunded';
  } else if (total > 0 && effectiveNet >= total) {
    paymentState = 'paid_in_full';
  } else if (depositSatisfied && (effectiveNet > 0 || reqDeposit === 0)) {
    paymentState = total === 0 ? 'paid_in_full' : 'deposit_paid';
  } else if (effectiveNet > 0) {
    paymentState = 'partial_deposit';
  } else {
    paymentState = 'unpaid';
  }

  return {
    orderTotalCents: total,
    requiredDepositCents: reqDeposit,
    grossPaidCents,
    refundedCents,
    netPaidCents,
    depositSatisfied,
    depositRemainingCents,
    balanceDueCents,
    overpaidCents,
    paymentState,
  };
}

export const PAYMENT_STATE_LABELS: Record<PaymentState, string> = {
  unpaid: 'Unpaid',
  partial_deposit: 'Partial Deposit',
  deposit_paid: 'Deposit Paid',
  paid_in_full: 'Paid in Full',
  partially_refunded: 'Partially Refunded',
  refunded: 'Refunded',
};

export const NOTIFICATION_EVENT_TYPES = [
  'quote_requested',
  'quote_ready',
  'quote_accepted',
  'deposit_confirmed',
  'filament_ordered',
  'order_delayed',
  'ready_for_pickup',
  'pickup_reminder',
  'uncollected_reminder',
  'pickup_requested',
  'print_failed',
  'order_completed',
  'low_inventory',
  'sync_problem',
  'test_notification',
] as const;

export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number];

/**
 * Replaces {{KEY}} placeholders safely. Missing keys resolve to empty string so
 * raw template tokens never leak to customers.
 */
export function renderNotificationTemplate(
  template: string,
  vars: Record<string, string>,
): string {
  return template.replace(/\{\{\s*([A-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = vars[key];
    return val !== undefined && val !== null ? String(val) : '';
  });
}

export function computePickupDeadlineIso(
  readyAtIso: string,
  deadlineDays: number,
): string {
  const baseMs = Date.parse(readyAtIso);
  const startMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const safeDays = Math.max(1, Math.min(180, Math.round(deadlineDays || 14)));
  return new Date(startMs + safeDays * 24 * 60 * 60 * 1000).toISOString();
}

export function computeBcSupplyDateIso(
  acceptedAtIso: string,
  turnaroundMaxDays: number,
): string {
  const baseMs = Date.parse(acceptedAtIso);
  const startMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const calendarDays = Math.max(10, Math.ceil(Math.max(1, turnaroundMaxDays || 3) * 1.5));
  return new Date(startMs + calendarDays * 24 * 60 * 60 * 1000).toISOString();
}
