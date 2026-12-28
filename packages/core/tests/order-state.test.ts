import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  canTransitionOrderStatus,
  requiresDepositBeforeProduction,
  toCustomerFriendlyStatus,
} from '../src/index.ts';

describe('Order state machine', () => {
  it('defines all 22 expected order statuses', () => {
    expect(ORDER_STATUSES).toHaveLength(22);
  });

  it('prevents jumping directly from quote_requested to printing', () => {
    expect(canTransitionOrderStatus('quote_requested', 'printing')).toBe(false);
    expect(canTransitionOrderStatus('awaiting_deposit', 'ready_to_print')).toBe(false);
  });

  it('allows valid quote-to-pickup lifecycle transitions', () => {
    expect(canTransitionOrderStatus('quote_requested', 'awaiting_review')).toBe(true);
    expect(canTransitionOrderStatus('awaiting_review', 'awaiting_slicing')).toBe(true);
    expect(canTransitionOrderStatus('awaiting_slicing', 'quote_prepared')).toBe(true);
    expect(canTransitionOrderStatus('quote_prepared', 'quote_sent')).toBe(true);
    expect(canTransitionOrderStatus('quote_sent', 'awaiting_customer_acceptance')).toBe(true);
    expect(canTransitionOrderStatus('awaiting_customer_acceptance', 'awaiting_deposit')).toBe(true);
    expect(canTransitionOrderStatus('awaiting_deposit', 'deposit_received')).toBe(true);
    expect(canTransitionOrderStatus('deposit_received', 'ready_to_print')).toBe(true);
    expect(canTransitionOrderStatus('ready_to_print', 'printing')).toBe(true);
    expect(canTransitionOrderStatus('printing', 'quality_inspection')).toBe(true);
    expect(canTransitionOrderStatus('quality_inspection', 'ready_for_pickup')).toBe(true);
    expect(canTransitionOrderStatus('ready_for_pickup', 'completed')).toBe(true);
  });

  it('prevents transitions out of refunded terminal state or self-transitions', () => {
    expect(canTransitionOrderStatus('refunded', 'printing')).toBe(false);
    expect(canTransitionOrderStatus('quote_requested', 'quote_requested')).toBe(false);
  });

  it('enforces deposit requirement for all production and fulfillment states', () => {
    expect(requiresDepositBeforeProduction('awaiting_deposit')).toBe(false);
    expect(requiresDepositBeforeProduction('deposit_received')).toBe(true);
    expect(requiresDepositBeforeProduction('printing')).toBe(true);
    expect(requiresDepositBeforeProduction('ready_for_pickup')).toBe(true);
  });

  it('maps every internal status to a customer-friendly status', () => {
    for (const status of ORDER_STATUSES) {
      const mapped = toCustomerFriendlyStatus(status);
      expect(mapped.label.length).toBeGreaterThan(0);
      expect(mapped.description.length).toBeGreaterThan(0);
    }
  });
});
