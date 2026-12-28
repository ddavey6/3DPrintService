export const ORDER_STATUSES = [
  'quote_requested',
  'awaiting_review',
  'awaiting_slicing',
  'quote_prepared',
  'quote_sent',
  'awaiting_customer_acceptance',
  'awaiting_deposit',
  'deposit_received',
  'awaiting_filament_purchase',
  'filament_ordered',
  'awaiting_filament_delivery',
  'ready_to_print',
  'printing',
  'print_failed',
  'reprinting',
  'quality_inspection',
  'ready_for_pickup',
  'pickup_scheduled',
  'completed',
  'cancelled',
  'refunded',
  'uncollected',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const QUOTE_PIPELINE_STATUSES = [
  'quote_requested',
  'awaiting_review',
  'awaiting_slicing',
  'quote_prepared',
  'quote_sent',
  'awaiting_customer_acceptance',
  'awaiting_deposit',
  'cancelled',
] as const;

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  quote_requested: ['awaiting_review', 'awaiting_slicing', 'quote_prepared', 'cancelled'],
  awaiting_review: ['awaiting_slicing', 'quote_prepared', 'cancelled'],
  awaiting_slicing: ['quote_prepared', 'awaiting_review', 'cancelled'],
  quote_prepared: ['quote_sent', 'awaiting_slicing', 'cancelled'],
  quote_sent: ['awaiting_customer_acceptance', 'quote_prepared', 'cancelled'],
  awaiting_customer_acceptance: ['awaiting_deposit', 'quote_prepared', 'cancelled'],
  awaiting_deposit: ['deposit_received', 'cancelled'],
  deposit_received: ['awaiting_filament_purchase', 'ready_to_print', 'cancelled', 'refunded'],
  awaiting_filament_purchase: ['filament_ordered', 'ready_to_print', 'cancelled', 'refunded'],
  filament_ordered: ['awaiting_filament_delivery', 'cancelled', 'refunded'],
  awaiting_filament_delivery: ['ready_to_print', 'cancelled', 'refunded'],
  ready_to_print: ['printing', 'awaiting_filament_purchase', 'cancelled', 'refunded'],
  printing: ['quality_inspection', 'print_failed', 'cancelled', 'refunded'],
  print_failed: ['reprinting', 'ready_to_print', 'awaiting_filament_purchase', 'cancelled', 'refunded'],
  reprinting: ['quality_inspection', 'print_failed', 'cancelled', 'refunded'],
  quality_inspection: ['ready_for_pickup', 'reprinting', 'print_failed', 'cancelled', 'refunded'],
  ready_for_pickup: ['pickup_scheduled', 'completed', 'uncollected', 'refunded'],
  pickup_scheduled: ['completed', 'ready_for_pickup', 'uncollected', 'refunded'],
  completed: ['refunded'],
  cancelled: ['refunded'],
  refunded: [],
  uncollected: ['pickup_scheduled', 'completed', 'refunded', 'cancelled'],
};

const DEPOSIT_REQUIRED_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'deposit_received',
  'awaiting_filament_purchase',
  'filament_ordered',
  'awaiting_filament_delivery',
  'ready_to_print',
  'printing',
  'print_failed',
  'reprinting',
  'quality_inspection',
  'ready_for_pickup',
  'pickup_scheduled',
  'completed',
  'uncollected',
]);

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return false;
  return ALLOWED_ORDER_TRANSITIONS[from].includes(to);
}

export function requiresDepositBeforeProduction(status: OrderStatus): boolean {
  return DEPOSIT_REQUIRED_STATUSES.has(status);
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  quote_requested: 'Quote Requested',
  awaiting_review: 'Awaiting Review',
  awaiting_slicing: 'Awaiting Slicing',
  quote_prepared: 'Quote Prepared',
  quote_sent: 'Quote Sent',
  awaiting_customer_acceptance: 'Awaiting Acceptance',
  awaiting_deposit: 'Awaiting Deposit',
  deposit_received: 'Deposit Received',
  awaiting_filament_purchase: 'Awaiting Filament Purchase',
  filament_ordered: 'Filament Ordered',
  awaiting_filament_delivery: 'Awaiting Filament Delivery',
  ready_to_print: 'Ready to Print',
  printing: 'Printing',
  print_failed: 'Print Failed',
  reprinting: 'Reprinting',
  quality_inspection: 'Quality Inspection',
  ready_for_pickup: 'Ready for Pickup',
  pickup_scheduled: 'Pickup Scheduled',
  completed: 'Completed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  uncollected: 'Uncollected',
};

export interface CustomerFriendlyStatus {
  label: string;
  stage: 'submitted' | 'reviewing' | 'awaiting_you' | 'materials' | 'printing' | 'pickup' | 'done' | 'closed';
  description: string;
}

export function toCustomerFriendlyStatus(status: OrderStatus): CustomerFriendlyStatus {
  switch (status) {
    case 'quote_requested':
      return {
        label: 'Request Received',
        stage: 'submitted',
        description: 'We received your request and will review it shortly.',
      };
    case 'awaiting_review':
    case 'awaiting_slicing':
    case 'quote_prepared':
      return {
        label: 'Being Reviewed & Sliced',
        stage: 'reviewing',
        description: 'We are inspecting and slicing your model in Bambu Studio for an accurate price.',
      };
    case 'quote_sent':
    case 'awaiting_customer_acceptance':
      return {
        label: 'Quote Ready for Acceptance',
        stage: 'awaiting_you',
        description: 'Your reviewed quote is ready for your confirmation.',
      };
    case 'awaiting_deposit':
      return {
        label: 'Awaiting Deposit',
        stage: 'awaiting_you',
        description: 'Please send your Interac e-Transfer deposit to queue production.',
      };
    case 'deposit_received':
    case 'ready_to_print':
      return {
        label: 'Queued for Printing',
        stage: 'printing',
        description: 'Deposit confirmed! Your order is in our print queue.',
      };
    case 'awaiting_filament_purchase':
    case 'filament_ordered':
    case 'awaiting_filament_delivery':
      return {
        label: 'Ordering Filament',
        stage: 'materials',
        description: 'We are sourcing the requested filament colour before printing.',
      };
    case 'printing':
    case 'print_failed':
    case 'reprinting':
    case 'quality_inspection':
      return {
        label: 'In Production',
        stage: 'printing',
        description: 'Your part is being printed and inspected for quality.',
      };
    case 'ready_for_pickup':
    case 'pickup_scheduled':
      return {
        label: 'Ready for Local Pickup',
        stage: 'pickup',
        description: 'Your finished print is ready for pickup in Courtenay.',
      };
    case 'completed':
      return {
        label: 'Completed',
        stage: 'done',
        description: 'Order picked up and completed. Thank you for supporting local!',
      };
    case 'uncollected':
      return {
        label: 'Awaiting Pickup Follow-Up',
        stage: 'pickup',
        description: 'Please contact us to arrange pickup for your completed print.',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        stage: 'closed',
        description: 'This request or order has been cancelled.',
      };
    case 'refunded':
      return {
        label: 'Refunded',
        stage: 'closed',
        description: 'A refund has been issued for this order.',
      };
  }
}
