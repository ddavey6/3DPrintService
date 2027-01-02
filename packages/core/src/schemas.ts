import { z } from 'zod';
import { DEFAULT_FINANCE_SETTINGS, DEFAULT_NOTIFICATION_SETTINGS } from './defaults.ts';
import { slicerImportRecordSchema } from './files.ts';
import { financeSettingsSchema } from './finance.ts';
import { ORDER_STATUSES } from './order-state.ts';
import { PAYMENT_ENTRY_TYPES, PAYMENT_METHODS } from './payments.ts';

export const RECOGNIZED_MODEL_HOSTS: Record<string, string> = {
  'makerworld.com': 'MakerWorld',
  'printables.com': 'Printables',
  'thingiverse.com': 'Thingiverse',
  'thangs.com': 'Thangs',
  'cults3d.com': 'Cults3D',
  'myminifactory.com': 'MyMiniFactory',
  'grabcad.com': 'GrabCAD',
};

export interface ExternalUrlValidationResult {
  valid: boolean;
  normalizedUrl: string | null;
  repository: string | null;
  error?: string;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '::1' ||
    host === '::' ||
    host === '0.0.0.0'
  ) {
    return true;
  }

  // IPv6 private/link-local/mapped ranges
  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:') || host.startsWith('::ffff:')) {
      return true;
    }
    return true; // Reject raw IPv6 literals for model links
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true;
    }
    return true; // Reject raw IPv4 literals for safety
  }

  // Require at least one dot for standard public domain names
  if (!host.includes('.')) {
    return true;
  }

  return false;
}

export function validateExternalModelUrl(rawUrl: string): ExternalUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: null, repository: null };
  }
  if (trimmed.length > 1000) {
    return { valid: false, normalizedUrl: null, repository: null, error: 'Model URL must be 1000 characters or fewer.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: null, repository: null, error: 'Enter a valid https:// model link.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, normalizedUrl: null, repository: null, error: 'Only secure https:// links are allowed.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, normalizedUrl: null, repository: null, error: 'Model links must not include credentials.' };
  }

  if (parsed.port && parsed.port !== '443') {
    return { valid: false, normalizedUrl: null, repository: null, error: 'Model links must use standard HTTPS port 443.' };
  }

  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { valid: false, normalizedUrl: null, repository: null, error: 'Local or private network addresses are not allowed.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  let repository = 'External Link';
  for (const [domain, label] of Object.entries(RECOGNIZED_MODEL_HOSTS)) {
    if (host === domain || host.endsWith(`.${domain}`)) {
      repository = label;
      break;
    }
  }

  return { valid: true, normalizedUrl: parsed.toString(), repository };
}

export const filamentBreakdownSchema = z.object({
  modelGrams: z.number().min(0).max(50000).default(0),
  supportGrams: z.number().min(0).max(50000).default(0),
  supportInterfaceGrams: z.number().min(0).max(50000).default(0),
  flushedGrams: z.number().min(0).max(50000).default(0),
  primeTowerGrams: z.number().min(0).max(50000).default(0),
  brimGrams: z.number().min(0).max(50000).default(0),
  otherGrams: z.number().min(0).max(50000).default(0),
});

export const quoteFilamentItemSchema = z.object({
  materialCode: z.string().min(1).max(40),
  colourName: z.string().max(80).optional(),
  productId: z.number().int().positive().nullable().optional(),
  totalGrams: z.number().min(0).max(50000).optional(),
  breakdown: filamentBreakdownSchema.optional(),
});

export const quotePlateSchema = z.object({
  name: z.string().max(80).optional(),
  copies: z.number().int().min(1).max(500).default(1),
  quantitiesAlreadyMultiplied: z.boolean().default(false),
  printTimeMinutes: z.number().min(0).max(100000).default(0),
  filaments: z.array(quoteFilamentItemSchema).min(1).max(16),
});

export const specialOrderModeSchema = z.enum([
  'unused_spool_formula',
  'flat_fee',
  'reduced_custom',
  'waived',
]);

export const specialOrderItemSchema = z.object({
  stockKey: z.string().min(1).max(300).optional(),
  label: z.string().max(120).optional(),
  mode: specialOrderModeSchema.default('unused_spool_formula'),
  spoolWeightGrams: z.number().min(1).max(10000).default(1000),
  spoolRetailCostCents: z.number().int().min(1, 'Enter the actual CAD spool price.').max(1000000),
  consumedGrams: z.number().min(0).max(50000),
  spoolsRequired: z.number().int().min(1).max(50).default(1),
  supplierShippingCents: z.number().int().min(0).max(500000).default(0),
  supplierTaxCents: z.number().int().min(0).max(500000).default(0),
  customSurchargeCents: z.number().int().min(0).max(1000000).optional(),
});

export const promoDiscountTypeSchema = z.enum(['percent', 'fixed_cents', 'friends_cost']);

export const promoCodeStringSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{2,32}$/, 'Promo code must be 2-32 letters, numbers, hyphens, or underscores.');

export const quoteCalculationInputSchema = z.object({
  plates: z.array(quotePlateSchema).min(1).max(50),
  cadDesignHours: z.number().min(0).max(500).default(0),
  finishingHours: z.number().min(0).max(500).default(0),
  isRush: z.boolean().default(false),
  specialOrders: z.array(specialOrderItemSchema).max(20).default([]).refine((orders) => {
    const keys = orders.flatMap(o => o.stockKey ? [o.stockKey] : []);
    return new Set(keys).size === keys.length;
  }, 'Only add each stock shortage once.'),
  discountPercent: z.number().min(0).max(100).default(0),
  discountFixedCents: z.number().int().min(0).max(10000000).default(0),
  manualAdjustmentCents: z.number().int().min(-10000000).max(10000000).default(0),
  manualAdjustmentReason: z.string().trim().max(300).optional().default(''),
  promoCode: z.string().trim().max(32).optional().default(''),
  stockStatus: z.enum(['in_stock', 'insufficient_stock', 'special_order']).default('in_stock'),
  classification: z.enum(['instant_estimate', 'reviewed_quote', 'confirmed_order']).default('instant_estimate'),
});

export const materialRateRuleSchema = z.object({
  code: z.string().regex(/^[A-Z0-9_]+$/).min(2).max(40),
  name: z.string().min(1).max(80),
  ratePer100gCents: z.number().int().min(0).max(500000),
  machineHourRateOverrideCents: z.number().int().min(0).max(50000).nullable(),
  requiresEnclosure: z.boolean(),
  amsCompatible: z.boolean(),
  description: z.string().max(400),
  active: z.boolean(),
});

export const pricingRulesSchema = z.object({
  currency: z.literal('CAD'),
  materials: z.array(materialRateRuleSchema).min(1).max(100),
  machineHourRateCents: z.number().int().min(0).max(50000),
  minimumOrderCents: z.number().int().min(0).max(100000),
  cadDesignHourlyCents: z.number().int().min(0).max(500000),
  finishingHourlyCents: z.number().int().min(0).max(500000),
  rushSurchargePercent: z.number().min(0).max(300),
  inventoryReservePercent: z.number().min(0).max(200),
  standardDepositPercent: z.number().min(0).max(100),
  standardDepositMinCents: z.number().int().min(0).max(500000),
  specialOrderDepositPercent: z.number().min(0).max(100),
  cadDepositPercent: z.number().min(0).max(100),
  rushDepositPercent: z.number().min(0).max(100),
  gstEnabled: z.boolean(),
  gstRatePercent: z.number().min(0).max(30),
  pstEnabled: z.boolean(),
  pstRatePercent: z.number().min(0).max(30),
  inStockMinDays: z.number().int().min(0).max(120),
  inStockMaxDays: z.number().int().min(0).max(120),
  insufficientStockMinDays: z.number().int().min(0).max(120),
  insufficientStockMaxDays: z.number().int().min(0).max(120),
  specialOrderMinDays: z.number().int().min(0).max(120),
  specialOrderMaxDays: z.number().int().min(0).max(120),
});

export const policyEntrySchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/).min(1).max(60),
  title: z.string().min(1).max(120),
  content: z.string().min(1).max(4000),
});

export const notificationTemplateSchema = z.object({
  eventType: z.enum([
    'quote_requested',
    'quote_ready',
    'deposit_confirmed',
    'filament_ordered',
    'order_delayed',
    'ready_for_pickup',
    'pickup_reminder',
    'order_completed',
  ]),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(4000),
});

export const notificationSettingsSchema = z.object({
  customerEmailEnabled: z.boolean().default(true),
  adminEmailEnabled: z.boolean().default(true),
  adminPushEnabled: z.boolean().default(true),
  pickupReminderDays: z.number().int().min(1).max(90).default(7),
  templates: z.array(notificationTemplateSchema).min(1).max(20),
});

export const businessSettingsSchema = z.object({
  businessName: z.string().min(1).max(120),
  tagline: z.string().max(300),
  publicPickupArea: z.string().min(1).max(120),
  contactEmail: z.string().email().max(200),
  contactPhone: z.string().max(40).default(''),
  privatePickupAddress: z.string().min(1).max(400),
  interacEmail: z.string().email().max(200),
  eTransferInstructionsTemplate: z.string().min(1).max(1000),
  pickupDeadlineDays: z.number().int().min(1).max(180),
  policies: z.array(policyEntrySchema).min(1).max(20),
  notifications: notificationSettingsSchema.optional().default(DEFAULT_NOTIFICATION_SETTINGS),
  finance: financeSettingsSchema.optional().default(DEFAULT_FINANCE_SETTINGS),
});

export const publicQuoteRequestSchema = z
  .object({
    customerName: z.string().trim().min(2).max(120),
    customerEmail: z.string().trim().email().max(200),
    customerPhone: z.string().trim().max(40).optional().default(''),
    externalModelUrl: z.string().trim().max(1000).optional().default(''),
    modelDescription: z.string().trim().max(1000).optional().default(''),
    materials: z
      .array(
        z.object({
          materialCode: z.string().min(1).max(40),
          colourName: z.string().trim().max(80).default(''),
          productId: z.number().int().positive().optional(),
        }),
      )
      .min(1)
      .max(12),
    quantity: z.number().int().min(1).max(500).default(1),
    dimensionsScale: z.string().trim().max(160).optional().default(''),
    intendedUse: z.string().trim().max(400).optional().default(''),
    qualityRequirement: z.enum(['standard', 'strength', 'detail', 'unsure']).default('standard'),
    notes: z.string().trim().max(2000).optional().default(''),
    isRush: z.boolean().default(false),
    knownGrams: z.number().min(0).max(50000).optional(),
    knownPrintMinutes: z.number().min(0).max(100000).optional(),
    promoCode: z.string().trim().max(32).optional().default(''),
    estimateInput: quoteCalculationInputSchema.optional(),
    ipRightsConfirmed: z.literal(true, {
      errorMap: () => ({ message: 'Please confirm you have permission to print this model.' }),
    }),
    policyAccepted: z.literal(true, {
      errorMap: () => ({ message: 'Please accept our terms, deposit, and local pickup policies.' }),
    }),
    hasPendingFiles: z.boolean().optional().default(false),
    turnstileToken: z.string().optional().default(''),
  })
  .superRefine((data, ctx) => {
    const hasUrl = Boolean(data.externalModelUrl?.trim());
    const hasDesc = Boolean(data.modelDescription?.trim());
    if (!hasUrl && !hasDesc && !data.hasPendingFiles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['externalModelUrl'],
        message: 'Upload a 3D model file, provide a model link (MakerWorld, Printables, Thingiverse, etc.), or describe the part you need.',
      });
    }
    if (hasUrl) {
      const check = validateExternalModelUrl(data.externalModelUrl);
      if (!check.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['externalModelUrl'],
          message: check.error ?? 'Invalid model URL.',
        });
      }
    }
  });

export const adminLoginSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(200),
});

export const adminQuoteUpdateSchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  adminNotes: z.string().max(4000).optional(),
});

export const adminPricingUpdateSchema = z.object({
  rules: pricingRulesSchema,
  notes: z.string().max(300).optional().default('Updated via Admin Dashboard'),
});

export const adminQuoteRecalculateSchema = z.object({
  input: quoteCalculationInputSchema,
  assignedPrinterId: z.number().int().positive().nullable().optional(),
  saveAsPrepared: z.boolean().optional().default(false),
  filamentProductIds: z.array(z.number().int().positive().nullable()).max(100).optional(),
  promoCode: z.string().trim().max(32).nullable().optional(),
  slicerImport: slicerImportRecordSchema.optional(),
});

export const adminQuoteApproveSchema = z.object({
  input: quoteCalculationInputSchema.optional(),
  assignedPrinterId: z.number().int().positive().nullable().optional(),
  filamentProductIds: z.array(z.number().int().positive().nullable()).max(100).optional(),
  promoCode: z.string().trim().max(32).nullable().optional(),
  expiryDays: z.number().int().min(1).max(60).optional().default(14),
  publicNote: z.string().max(1000).optional().default(''),
  showFilamentBreakdown: z.boolean().optional().default(false),
  // Authenticated operator attestation for this specific approval; never inferred from pricing/import.
  bambuStudioReviewed: z.boolean().optional().default(false),
  allowProcurementExceedsTotal: z.boolean().optional().default(false),
});

export const publicPromoValidateSchema = z.object({
  code: z.string().trim().min(1, 'Enter a discount code.').max(32),
});

export const adminPromoCodeCreateSchema = z.object({
  code: promoCodeStringSchema,
  description: z.string().trim().max(200).optional().default(''),
  discountType: promoDiscountTypeSchema,
  discountPercent: z.number().min(0).max(100).optional().default(0),
  discountFixedCents: z.number().int().min(0).max(10_000_000).optional().default(0),
  friendsMaterialPercent: z.number().min(0).max(100).optional().default(25),
  friendsMachineHourCents: z.number().int().min(0).max(50_000).optional().default(0),
  friendsWaiveMinimum: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true),
  maxUses: z.number().int().positive().max(1_000_000).nullable().optional().default(null),
  expiresAt: z.string().trim().max(64).nullable().optional().default(null),
});

export const adminPromoCodeUpdateSchema = z.object({
  description: z.string().trim().max(200).optional(),
  discountType: promoDiscountTypeSchema.optional(),
  discountPercent: z.number().min(0).max(100).optional(),
  discountFixedCents: z.number().int().min(0).max(10_000_000).optional(),
  friendsMaterialPercent: z.number().min(0).max(100).optional(),
  friendsMachineHourCents: z.number().int().min(0).max(50_000).optional(),
  friendsWaiveMinimum: z.boolean().optional(),
  isActive: z.boolean().optional(),
  maxUses: z.number().int().positive().max(1_000_000).nullable().optional(),
  expiresAt: z.string().trim().max(64).nullable().optional(),
});

export const adminQuoteBreakdownToggleSchema = z.object({
  showFilamentBreakdown: z.boolean(),
});

export const publicQuoteAcceptSchema = z.object({
  approvedAt: z.string().datetime(),
  acceptedTerms: z.literal(true, {
    errorMap: () => ({ message: 'Please confirm acceptance of the reviewed quote and deposit policy.' }),
  }),
  customerNote: z.string().trim().max(1000).optional().default(''),
});

export const adminRecordPaymentSchema = z.object({
  entryType: z.enum(PAYMENT_ENTRY_TYPES),
  method: z.enum(PAYMENT_METHODS).default('interac_etransfer'),
  amountCents: z.number().int().positive().max(100_000_000),
  referenceCode: z.string().trim().max(120).optional().default(''),
  payerName: z.string().trim().max(120).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
  receivedAt: z.string().datetime().optional(),
  autoConfirmDeposit: z.boolean().optional().default(true),
  autoReserveFilament: z.boolean().optional().default(true),
  markRefunded: z.boolean().optional().default(false),
});

export const adminOrderTransitionSchema = z.object({
  toStatus: z.enum(ORDER_STATUSES),
  note: z.string().trim().max(1000).optional().default(''),
  assignedPrinterId: z.number().int().positive().nullable().optional(),
  filamentSupplierEta: z.string().trim().max(40).optional().default(''),
  pickupScheduledAt: z.string().trim().max(120).optional().default(''),
  pickupNotes: z.string().trim().max(500).optional().default(''),
  cancellationReason: z.string().trim().max(500).optional().default(''),
  allowUnpaidBalance: z.boolean().optional().default(false),
  consumeReservations: z.boolean().optional().default(true),
  actualConsumedGrams: z.number().min(0).max(50000).optional(),
  wastedGrams: z.number().min(0).max(50000).optional(),
  notifyCustomer: z.boolean().optional().default(true),
});

export const adminOrderReserveSchema = z.object({
  reservePercent: z.number().min(0).max(200).optional(),
  riskLevel: z.enum(['standard', 'high_risk', 'custom']).optional().default('standard'),
  notes: z.string().trim().max(300).optional().default(''),
});

export const adminManualNotifySchema = z.object({
  eventType: z.enum([
    'quote_ready',
    'deposit_confirmed',
    'filament_ordered',
    'order_delayed',
    'ready_for_pickup',
    'pickup_reminder',
    'uncollected_reminder',
    'order_completed',
  ]),
  customNote: z.string().trim().max(600).optional().default(''),
  force: z.boolean().optional().default(false),
});

export const adminTestNotificationSchema = z.object({
  channel: z.enum(['email', 'push', 'both']),
  toEmail: z.string().trim().email().max(200).optional(),
});

export const publicPickupRequestSchema = z.object({
  preferredWindow: z.string().trim().min(3).max(160),
  note: z.string().trim().max(400).optional().default(''),
});

