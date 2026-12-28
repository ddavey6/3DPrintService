import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  computeBcSupplyDateIso,
  computePaymentSummary,
  computePickupDeadlineIso,
  renderNotificationTemplate,
  shouldReleasePickupAddress,
} from '../src/index.ts';

describe('payments ledger math', () => {
  it('computes unpaid, partial deposit, deposit paid, and paid in full states accurately', () => {
    const unpaid = computePaymentSummary(4000, 1000, []);
    expect(unpaid.paymentState).toBe('unpaid');
    expect(unpaid.depositSatisfied).toBe(false);
    expect(unpaid.depositRemainingCents).toBe(1000);
    expect(unpaid.balanceDueCents).toBe(4000);

    const partial = computePaymentSummary(4000, 1000, [
      { entryType: 'partial_payment', amountCents: 600 },
    ]);
    expect(partial.paymentState).toBe('partial_deposit');
    expect(partial.depositSatisfied).toBe(false);
    expect(partial.depositRemainingCents).toBe(400);
    expect(partial.balanceDueCents).toBe(3400);

    const depPaid = computePaymentSummary(4000, 1000, [
      { entryType: 'partial_payment', amountCents: 600 },
      { entryType: 'deposit', amountCents: 400 },
    ]);
    expect(depPaid.paymentState).toBe('deposit_paid');
    expect(depPaid.depositSatisfied).toBe(true);
    expect(depPaid.depositRemainingCents).toBe(0);
    expect(depPaid.balanceDueCents).toBe(3000);

    const full = computePaymentSummary(4000, 1000, [
      { entryType: 'deposit', amountCents: 1000 },
      { entryType: 'final_balance', amountCents: 3000 },
    ]);
    expect(full.paymentState).toBe('paid_in_full');
    expect(full.balanceDueCents).toBe(0);
    expect(full.overpaidCents).toBe(0);
  });

  it('tracks partial refunds, full refunds, and overpayments', () => {
    const partialRefund = computePaymentSummary(5000, 1250, [
      { entryType: 'deposit', amountCents: 2000 },
      { entryType: 'refund', amountCents: 500 },
    ]);
    expect(partialRefund.grossPaidCents).toBe(2000);
    expect(partialRefund.refundedCents).toBe(500);
    expect(partialRefund.netPaidCents).toBe(1500);
    expect(partialRefund.paymentState).toBe('partially_refunded');
    expect(partialRefund.depositSatisfied).toBe(true);
    expect(partialRefund.balanceDueCents).toBe(3500);

    const fullRefund = computePaymentSummary(5000, 1250, [
      { entryType: 'deposit', amountCents: 1250 },
      { entryType: 'refund', amountCents: 1250 },
    ]);
    expect(fullRefund.paymentState).toBe('refunded');
    expect(fullRefund.netPaidCents).toBe(0);
    expect(fullRefund.depositSatisfied).toBe(false);
    expect(fullRefund.balanceDueCents).toBe(5000);

    const overpaid = computePaymentSummary(2000, 500, [
      { entryType: 'deposit', amountCents: 2500 },
    ]);
    expect(overpaid.overpaidCents).toBe(500);
    expect(overpaid.balanceDueCents).toBe(0);
    expect(overpaid.paymentState).toBe('paid_in_full');
  });

  it('handles $0 deposit requirements cleanly', () => {
    const zeroDep = computePaymentSummary(0, 0, []);
    expect(zeroDep.depositSatisfied).toBe(true);
    expect(zeroDep.paymentState).toBe('paid_in_full');
    expect(zeroDep.balanceDueCents).toBe(0);
  });
});

describe('pickup address privacy gate', () => {
  it('releases private pickup address ONLY in pickup stages when deposit is satisfied', () => {
    const allowed = new Set(['ready_for_pickup', 'pickup_scheduled', 'uncollected']);
    for (const status of ORDER_STATUSES) {
      expect(shouldReleasePickupAddress(status, false)).toBe(false);
      expect(shouldReleasePickupAddress(status, true)).toBe(allowed.has(status));
    }
  });
});

describe('notification templates and dates', () => {
  it('replaces known placeholders and strips missing tokens so raw {{...}} never leaks', () => {
    const rendered = renderNotificationTemplate(
      'Hi {{CUSTOMER_NAME}}, order {{QUOTE_NUMBER}} total {{TOTAL}}. {{UNKNOWN_KEY}}',
      {
        CUSTOMER_NAME: 'Jordan',
        QUOTE_NUMBER: 'CV-2026-0007',
        TOTAL: '$20.00 CAD',
      },
    );
    expect(rendered).toBe('Hi Jordan, order CV-2026-0007 total $20.00 CAD. ');
    expect(rendered.includes('{{')).toBe(false);
  });

  it('computes pickup deadline and BC agreed supply date', () => {
    const readyAt = '2026-12-01T18:00:00.000Z';
    expect(computePickupDeadlineIso(readyAt, 14)).toBe('2026-12-15T18:00:00.000Z');
    // Standard 3 business days -> minimum 10 calendar days buffer
    expect(computeBcSupplyDateIso(readyAt, 3)).toBe('2026-12-11T18:00:00.000Z');
    // Special order 14 business days -> ceil(14 * 1.5) = 21 calendar days
    expect(computeBcSupplyDateIso(readyAt, 14)).toBe('2026-12-22T18:00:00.000Z');
  });
});
