import { z } from 'zod';

export const SPOOL_LOCATIONS = [
  'x2d_ams',
  'a1_mini_ams',
  'external_spool_holder',
  'storage_shelf',
  'filament_dryer',
  'unopened_stock',
  'empty_discarded',
] as const;

export type SpoolLocation = (typeof SPOOL_LOCATIONS)[number];

export const SPOOL_LOCATION_LABELS: Record<SpoolLocation, string> = {
  x2d_ams: 'X2D AMS 2 Pro',
  a1_mini_ams: 'A1 Mini AMS',
  external_spool_holder: 'External Spool Holder',
  storage_shelf: 'Storage Shelf',
  filament_dryer: 'Filament Dryer',
  unopened_stock: 'Unopened Stock',
  empty_discarded: 'Empty / Discarded',
};

export const SPOOL_STATUSES = ['active', 'empty', 'archived'] as const;
export type SpoolStatus = (typeof SPOOL_STATUSES)[number];

export const ADJUSTMENT_METHODS = [
  'percent_estimate',
  'gram_estimate',
  'physical_weighing',
  'business_print',
  'personal_print',
  'failed_print',
  'bulk_import',
  'ams_sync',
  'manual_correction',
  'initial_entry',
] as const;

export type AdjustmentMethod = (typeof ADJUSTMENT_METHODS)[number];

export const ADJUSTMENT_METHOD_LABELS: Record<AdjustmentMethod, string> = {
  percent_estimate: 'Percentage Estimate',
  gram_estimate: 'Gram Estimate',
  physical_weighing: 'Physical Scale Weighing',
  business_print: 'Business Print Consumption',
  personal_print: 'Personal Print (No Revenue)',
  failed_print: 'Failed Print Waste',
  bulk_import: 'Bulk Import',
  ams_sync: 'AMS Sync Telemetry',
  manual_correction: 'Manual Correction',
  initial_entry: 'Initial Stock Entry',
};

export const MEASUREMENT_RELIABILITY = {
  scale: 5,
  print_deduction: 4,
  manual_grams: 3,
  manual_percent: 2,
  ams_sync: 1,
  initial_entry: 3,
  bulk_import: 3,
} as const;

export type MeasurementSource = keyof typeof MEASUREMENT_RELIABILITY;

export const AVAILABILITY_STATUSES = [
  'in_stock',
  'limited_stock',
  'insufficient_stock',
  'special_order',
  'unavailable',
] as const;

export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

export const AVAILABILITY_LABELS: Record<AvailabilityStatus, string> = {
  in_stock: 'In Stock',
  limited_stock: 'Limited Stock',
  insufficient_stock: 'Insufficient Stock',
  special_order: 'Special Order',
  unavailable: 'Unavailable',
};

export const RESERVE_RISK_PRESETS = {
  standard: { label: 'Standard (15%)', percent: 15 },
  moderate: { label: 'Moderate (35%)', percent: 35 },
  high_risk: { label: 'High Risk / Full Reprint (100%)', percent: 100 },
} as const;

export const LOW_STOCK_THRESHOLD_G = 250;

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function calculateRemainingFromScale(
  grossWeightG: number,
  emptySpoolWeightG: number,
): number {
  return Math.max(0, round1(grossWeightG - emptySpoolWeightG));
}

export function calculateRemainingFromPercent(
  originalWeightG: number,
  percent: number,
): number {
  const clampedPct = Math.min(100, Math.max(0, percent));
  return Math.max(0, round1((originalWeightG * clampedPct) / 100));
}

export function calculateRequiredGramsWithReserve(
  estimatedGrams: number,
  reservePercent: number,
): { estimatedGrams: number; reservePercent: number; reserveGrams: number; requiredGrams: number; reprintWarning: boolean } {
  const est = Math.max(0, round1(estimatedGrams));
  const pct = Math.max(0, reservePercent);
  const requiredGrams = est > 0 ? Math.ceil(est * (1 + pct / 100)) : 0;
  const reserveGrams = Math.max(0, round1(requiredGrams - est));
  return {
    estimatedGrams: est,
    reservePercent: pct,
    reserveGrams,
    requiredGrams,
    reprintWarning: est > 0 && pct < 100,
  };
}

export function classifyProductAvailability(params: {
  isActive: boolean;
  specialOrderable: boolean;
  physicalGrams: number;
  reservedGrams: number;
  requiredGrams?: number;
  lowStockThresholdG?: number;
}): {
  status: AvailabilityStatus;
  availableGrams: number;
  shortfallGrams: number;
  overReservedGrams: number;
} {
  const {
    isActive,
    specialOrderable,
    physicalGrams,
    reservedGrams,
    requiredGrams,
    lowStockThresholdG = LOW_STOCK_THRESHOLD_G,
  } = params;

  const net = round1(physicalGrams - reservedGrams);
  const availableGrams = Math.max(0, net);
  const overReservedGrams = net < 0 ? round1(Math.abs(net)) : 0;

  if (!isActive) {
    return { status: 'unavailable', availableGrams, shortfallGrams: 0, overReservedGrams };
  }

  if (typeof requiredGrams === 'number' && requiredGrams > 0) {
    if (availableGrams >= requiredGrams) {
      return {
        status: availableGrams <= lowStockThresholdG ? 'limited_stock' : 'in_stock',
        availableGrams,
        shortfallGrams: 0,
        overReservedGrams,
      };
    }
    const shortfallGrams = round1(requiredGrams - availableGrams);
    if (availableGrams > 0) {
      return { status: 'insufficient_stock', availableGrams, shortfallGrams, overReservedGrams };
    }
    return {
      status: specialOrderable ? 'special_order' : 'unavailable',
      availableGrams,
      shortfallGrams,
      overReservedGrams,
    };
  }

  if (availableGrams <= 0) {
    return {
      status: specialOrderable ? 'special_order' : 'unavailable',
      availableGrams,
      shortfallGrams: 0,
      overReservedGrams,
    };
  }

  if (availableGrams < lowStockThresholdG) {
    return { status: 'limited_stock', availableGrams, shortfallGrams: 0, overReservedGrams };
  }

  return { status: 'in_stock', availableGrams, shortfallGrams: 0, overReservedGrams };
}

export interface AllocationCandidateSpool {
  id: number;
  spoolCode: string;
  location: SpoolLocation;
  status: SpoolStatus;
  remainingG: number;
  reservedG: number;
  amsSlot: number | null;
}

export interface PlannedAllocationLine {
  spoolId: number;
  spoolCode: string;
  location: SpoolLocation;
  amsSlot: number | null;
  availableBeforeG: number;
  allocateGrams: number;
}

export function planSpoolAllocation(params: {
  spools: AllocationCandidateSpool[];
  nominalWeightG: number;
  estimatedGrams: number;
  reservePercent: number;
  allowMultiSpoolSwap: boolean;
}): {
  canFulfill: boolean;
  requiresSpoolChange: boolean;
  needsSpecialOrder: boolean;
  requiredGrams: number;
  allocatedGrams: number;
  shortfallGrams: number;
  recommendedSpoolsToOrder: number;
  reprintWarning: boolean;
  allocations: PlannedAllocationLine[];
} {
  const { requiredGrams, reprintWarning } = calculateRequiredGramsWithReserve(
    params.estimatedGrams,
    params.reservePercent,
  );
  const nominal = params.nominalWeightG > 0 ? params.nominalWeightG : 1000;

  if (requiredGrams <= 0) {
    return {
      canFulfill: true,
      requiresSpoolChange: false,
      needsSpecialOrder: false,
      requiredGrams: 0,
      allocatedGrams: 0,
      shortfallGrams: 0,
      recommendedSpoolsToOrder: 0,
      reprintWarning: false,
      allocations: [],
    };
  }

  const eligible = params.spools
    .filter((s) => s.status === 'active')
    .map((s) => ({
      ...s,
      availableG: Math.max(0, round1(s.remainingG - s.reservedG)),
    }))
    .filter((s) => s.availableG > 0);

  const isLoaded = (loc: SpoolLocation) =>
    loc === 'x2d_ams' || loc === 'a1_mini_ams' || loc === 'external_spool_holder';

  // Prefer single sufficient spool: already loaded in AMS/holder first, then smallest sufficient spool (minimizes leftovers).
  const singleCandidates = eligible
    .filter((s) => s.availableG >= requiredGrams)
    .sort((a, b) => {
      const aLoaded = isLoaded(a.location) ? 0 : 1;
      const bLoaded = isLoaded(b.location) ? 0 : 1;
      if (aLoaded !== bLoaded) return aLoaded - bLoaded;
      return a.availableG - b.availableG;
    });

  if (singleCandidates.length > 0) {
    const pick = singleCandidates[0]!;
    return {
      canFulfill: true,
      requiresSpoolChange: false,
      needsSpecialOrder: false,
      requiredGrams,
      allocatedGrams: requiredGrams,
      shortfallGrams: 0,
      recommendedSpoolsToOrder: 0,
      reprintWarning,
      allocations: [
        {
          spoolId: pick.id,
          spoolCode: pick.spoolCode,
          location: pick.location,
          amsSlot: pick.amsSlot,
          availableBeforeG: pick.availableG,
          allocateGrams: requiredGrams,
        },
      ],
    };
  }

  if (!params.allowMultiSpoolSwap) {
    const bestAvailable = eligible.reduce((max, s) => Math.max(max, s.availableG), 0);
    const shortfallGrams = round1(Math.max(0, requiredGrams - bestAvailable));
    return {
      canFulfill: false,
      requiresSpoolChange: eligible.length > 1,
      needsSpecialOrder: true,
      requiredGrams,
      allocatedGrams: 0,
      shortfallGrams,
      recommendedSpoolsToOrder: Math.max(1, Math.ceil(requiredGrams / nominal)),
      reprintWarning,
      allocations: [],
    };
  }

  // Multi-spool plan: prefer loaded spools first, then largest available to minimize swaps.
  const ordered = [...eligible].sort((a, b) => {
    const aLoaded = isLoaded(a.location) ? 0 : 1;
    const bLoaded = isLoaded(b.location) ? 0 : 1;
    if (aLoaded !== bLoaded) return aLoaded - bLoaded;
    return b.availableG - a.availableG;
  });

  const allocations: PlannedAllocationLine[] = [];
  let remainingNeed = requiredGrams;
  let allocatedTotal = 0;

  for (const s of ordered) {
    if (remainingNeed <= 0) break;
    const take = round1(Math.min(s.availableG, remainingNeed));
    if (take <= 0) continue;
    allocations.push({
      spoolId: s.id,
      spoolCode: s.spoolCode,
      location: s.location,
      amsSlot: s.amsSlot,
      availableBeforeG: s.availableG,
      allocateGrams: take,
    });
    allocatedTotal = round1(allocatedTotal + take);
    remainingNeed = round1(Math.max(0, remainingNeed - take));
  }

  const canFulfill = remainingNeed <= 0;
  return {
    canFulfill,
    requiresSpoolChange: allocations.length > 1,
    needsSpecialOrder: !canFulfill,
    requiredGrams,
    allocatedGrams: allocatedTotal,
    shortfallGrams: remainingNeed,
    recommendedSpoolsToOrder: canFulfill ? 0 : Math.ceil(remainingNeed / nominal),
    reprintWarning,
    allocations,
  };
}

export function shouldAcceptMeasurement(params: {
  existingSource: string;
  existingReliability: number;
  existingMeasuredAt: string;
  incomingSource: string;
  incomingReliability: number;
  incomingMeasuredAt: string;
}): { accept: boolean; reason: string } {
  // Manual measurements/corrections by the owner always remain allowed.
  if (params.incomingSource !== 'ams_sync') {
    return { accept: true, reason: 'Manual measurement accepted.' };
  }

  const existingMs = Date.parse(params.existingMeasuredAt);
  const incomingMs = Date.parse(params.incomingMeasuredAt);
  if (Number.isFinite(existingMs) && Number.isFinite(incomingMs) && incomingMs < existingMs) {
    return {
      accept: false,
      reason: 'Rejected stale AMS sync reading older than the latest recorded measurement.',
    };
  }

  if (params.existingReliability > params.incomingReliability) {
    return {
      accept: false,
      reason: `Rejected lower-reliability AMS sync (${params.incomingReliability}) over existing ${params.existingSource} measurement (${params.existingReliability}).`,
    };
  }

  return { accept: true, reason: 'AMS sync accepted.' };
}

function normalizeOptionalHex(val: string | undefined): string {
  if (!val) return '';
  const cleaned = val.trim().replace(/^#/, '').toUpperCase();
  if (!cleaned) return '';
  return /^[0-9A-F]{6}$/.test(cleaned) ? `#${cleaned}` : val.trim();
}

export const filamentProductCreateSchema = z.object({
  manufacturer: z.string().trim().min(1).max(80),
  materialCode: z.string().regex(/^[A-Z0-9_]+$/).min(2).max(40),
  materialType: z.string().trim().min(1).max(60),
  productName: z.string().trim().min(1).max(120),
  colourName: z.string().trim().min(1).max(120),
  colourCode: z.string().trim().max(40).optional().default(''),
  sku: z.string().trim().max(80).optional().default(''),
  swatchHex: z
    .string()
    .trim()
    .max(16)
    .optional()
    .default('')
    .transform(normalizeOptionalHex)
    .refine((v) => v === '' || /^#[0-9A-F]{6}$/.test(v), 'Swatch hex must look like #RRGGBB.'),
  swatchHexes: z.array(z.string().trim().max(16)).max(8).optional(),
  nominalWeightG: z.number().positive().max(25000).default(1000),
  emptySpoolWeightG: z.number().min(0).max(5000).default(250),
  retailPriceCadCents: z.number().int().min(0).max(500000).nullable().optional().default(null),
  format: z.enum(['spool', 'refill']).default('spool'),
  supplierUrl: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default('')
    .refine((v) => v === '' || v.startsWith('https://'), 'Supplier URL must use https://.'),
  characteristics: z.string().trim().max(400).optional().default(''),
  printerCompatibility: z.array(z.string().min(1).max(40)).min(1).max(10).optional().default(['X2D', 'A1_MINI']),
  amsCompatible: z.boolean().default(true),
  specialOrderable: z.boolean().default(true),
  isActive: z.boolean().default(true),
  externalId: z.string().trim().max(120).optional(),
});

export const filamentProductUpdateSchema = filamentProductCreateSchema.partial();

export const spoolCreateSchema = z.object({
  spoolCode: z.string().trim().max(40).optional(),
  productId: z.number().int().positive(),
  rfidUid: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  originalWeightG: z.number().positive().max(25000).optional(),
  remainingG: z.number().min(0).max(25000).optional(),
  emptySpoolWeightG: z.number().min(0).max(5000).optional(),
  purchaseDate: z.string().trim().max(32).optional().nullable(),
  purchaseCostCadCents: z.number().int().min(0).max(500000).nullable().optional().default(null),
  retailReplacementCadCents: z.number().int().min(0).max(500000).nullable().optional().default(null),
  location: z.enum(SPOOL_LOCATIONS).default('storage_shelf'),
  printerId: z.number().int().positive().nullable().optional().default(null),
  amsSlot: z.number().int().min(1).max(16).nullable().optional().default(null),
  notes: z.string().trim().max(1000).optional().default(''),
});

export const spoolUpdateSchema = z.object({
  rfidUid: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => (v === undefined ? undefined : v && v.length > 0 ? v : null)),
  emptySpoolWeightG: z.number().min(0).max(5000).optional(),
  purchaseDate: z.string().trim().max(32).optional().nullable(),
  purchaseCostCadCents: z.number().int().min(0).max(500000).nullable().optional(),
  retailReplacementCadCents: z.number().int().min(0).max(500000).nullable().optional(),
  location: z.enum(SPOOL_LOCATIONS).optional(),
  printerId: z.number().int().positive().nullable().optional(),
  amsSlot: z.number().int().min(1).max(16).nullable().optional(),
  status: z.enum(SPOOL_STATUSES).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const spoolAdjustSchema = z.object({
  method: z.enum([
    'percent_estimate',
    'gram_estimate',
    'physical_weighing',
    'business_print',
    'personal_print',
    'failed_print',
    'ams_sync',
    'manual_correction',
  ]),
  percent: z.number().min(0).max(100).optional(),
  grams: z.number().min(0).max(25000).optional(),
  grossWeightG: z.number().min(0).max(30000).optional(),
  tareWeightG: z.number().min(0).max(5000).optional(),
  deductGrams: z.number().positive().max(25000).optional(),
  measuredAt: z.string().trim().max(40).optional(),
  quoteId: z.number().int().positive().nullable().optional(),
  reason: z.string().trim().max(400).optional().default(''),
  markEmptyIfZero: z.boolean().optional().default(true),
});

export const reservationPlanRequestSchema = z.object({
  productId: z.number().int().positive(),
  estimatedGrams: z.number().positive().max(50000),
  reservePercent: z.number().min(0).max(300).optional(),
  allowMultiSpoolSwap: z.boolean().optional().default(true),
});

export const createReservationBatchSchema = z.object({
  quoteId: z.number().int().positive().nullable().optional().default(null),
  orderReference: z.string().trim().max(80).optional().default(''),
  reservePercent: z.number().min(0).max(300).default(15),
  riskLevel: z.enum(['standard', 'high_risk', 'custom']).default('standard'),
  notes: z.string().trim().max(400).optional().default(''),
  items: z
    .array(
      z.object({
        spoolId: z.number().int().positive(),
        estimatedGrams: z.number().positive().max(50000),
        reservedGrams: z.number().positive().max(50000).optional(),
      }),
    )
    .min(1)
    .max(12),
});

export const resolveReservationSchema = z.object({
  action: z.enum(['consume', 'release', 'cancel']),
  actualConsumedGrams: z.number().min(0).max(50000).optional(),
  reason: z.string().trim().max(400).optional().default(''),
});

export const bulkSpoolImportRowSchema = z.object({
  spoolCode: z.string().trim().max(40).optional().default(''),
  externalId: z.string().trim().max(120).optional().default(''),
  manufacturer: z.string().trim().min(1).max(80).default('Bambu Lab'),
  materialCode: z.string().trim().max(40).default('PLA_BASIC'),
  colourName: z.string().trim().min(1).max(120),
  swatchHex: z.string().trim().max(16).optional().default(''),
  rfidUid: z.string().trim().max(80).optional().default(''),
  originalWeightG: z.number().positive().max(25000).default(1000),
  remainingG: z.number().min(0).max(25000),
  emptySpoolWeightG: z.number().min(0).max(5000).default(250),
  purchaseDate: z.string().trim().max(32).optional().default(''),
  purchaseCostCad: z.number().min(0).max(5000).nullable().optional().default(null),
  retailPriceCad: z.number().min(0).max(5000).nullable().optional().default(null),
  location: z.enum(SPOOL_LOCATIONS).default('storage_shelf'),
  amsSlot: z.number().int().min(1).max(16).nullable().optional().default(null),
  notes: z.string().trim().max(500).optional().default(''),
});

export const bulkSpoolImportRequestSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(250),
  duplicateStrategy: z.enum(['skip', 'update']).optional().default('skip'),
  createMissingProducts: z.boolean().optional().default(true),
});

export const bulkCatalogueImportRequestSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(250),
  duplicateStrategy: z.enum(['skip', 'update']).optional().default('skip'),
});
