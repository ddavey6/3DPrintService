import type { MaterialRateRule, PricingRules } from './defaults.ts';

export interface FilamentBreakdown {
  modelGrams: number;
  supportGrams: number;
  supportInterfaceGrams: number;
  flushedGrams: number;
  primeTowerGrams: number;
  brimGrams: number;
  otherGrams: number;
}

export interface QuoteFilamentItem {
  materialCode: string;
  colourName?: string;
  productId?: number | null;
  totalGrams?: number;
  breakdown?: Partial<FilamentBreakdown>;
}

export interface QuotePlateInput {
  name?: string;
  copies?: number;
  /** True if slicer printTimeMinutes and filament grams already include all copies on this plate. */
  quantitiesAlreadyMultiplied?: boolean;
  printTimeMinutes: number;
  filaments: QuoteFilamentItem[];
}

export type SpecialOrderMode = 'unused_spool_formula' | 'flat_fee' | 'reduced_custom' | 'waived';

// Previous automatic order basis. Keep it separate from the actual supplier cost.
export const AUTOMATIC_ORDER_BASIS_CENTS = 2499;

export interface SpecialOrderItem {
  stockKey?: string;
  label?: string;
  mode: SpecialOrderMode;
  spoolWeightGrams: number;
  spoolRetailCostCents: number;
  consumedGrams: number;
  spoolsRequired: number;
  supplierShippingCents: number;
  supplierTaxCents: number;
  customSurchargeCents?: number;
}

export type QuoteClassification = 'instant_estimate' | 'reviewed_quote' | 'confirmed_order';

export type PromoDiscountType = 'percent' | 'fixed_cents' | 'friends_cost';

export interface PromoRuleSnapshot {
  code: string;
  description?: string;
  discountType: PromoDiscountType;
  discountPercent?: number;
  discountFixedCents?: number;
  /** For friends_cost: percentage of standard material rate charged (e.g. 25 => $12/100g PLA becomes $3/100g). */
  friendsMaterialPercent?: number;
  /** For friends_cost: machine time rate in CAD cents per hour (default 0). */
  friendsMachineHourCents?: number;
  /** For friends_cost: whether to waive the standard minimum order fee (default true). */
  friendsWaiveMinimum?: boolean;
}

export interface QuoteCalculationInput {
  plates: QuotePlateInput[];
  cadDesignHours?: number;
  finishingHours?: number;
  isRush?: boolean;
  specialOrders?: SpecialOrderItem[];
  discountPercent?: number;
  discountFixedCents?: number;
  /** Server-resolved promo rule snapshot (never trusted directly from untrusted public clients). */
  promoRule?: PromoRuleSnapshot | null;
  /** Signed integer CAD cents: positive increases price, negative reduces price. */
  manualAdjustmentCents?: number;
  manualAdjustmentReason?: string;
  stockStatus?: 'in_stock' | 'insufficient_stock' | 'special_order';
  classification?: QuoteClassification;
}

export type PricingWarningCode =
  | 'COMPONENT_SUM_MISMATCH'
  | 'PROCUREMENT_EXCEEDS_TOTAL'
  | 'MINIMUM_ORDER_APPLIED'
  | 'UNKNOWN_MATERIAL_FALLBACK'
  | 'NO_SLICER_DATA';

export interface PricingWarning {
  code: PricingWarningCode;
  message: string;
}

export interface FilamentLineItemResult {
  plateIndex: number;
  plateName: string;
  materialCode: string;
  materialName: string;
  colourName?: string;
  ratePer100gCents: number;
  singleUnitGrams: number;
  effectiveGrams: number;
  costCents: number;
  breakdown?: Partial<FilamentBreakdown>;
}

export interface SpecialOrderLineItemResult {
  label: string;
  mode: SpecialOrderMode;
  spoolTotalCostCents: number;
  consumedReplacementCents: number;
  unusedPortionCents: number;
  handlingCents?: number;
  shippingAndTaxCents: number;
  surchargeCents: number;
  procurementCostCents: number;
}

export interface InventoryReserveEntry {
  materialCode: string;
  materialName: string;
  estimatedGrams: number;
  reserveGrams: number;
  totalRequiredGrams: number;
}

export interface QuoteCalculationResult {
  classification: QuoteClassification;
  isBindingQuote: boolean;
  currency: 'CAD';
  filamentLines: FilamentLineItemResult[];
  specialOrderLines: SpecialOrderLineItemResult[];
  totalFilamentGrams: number;
  totalPrintMinutes: number;
  materialTotalCents: number;
  machineTotalCents: number;
  printSubtotalBeforeMinCents: number;
  minimumOrderAdjustmentCents: number;
  printSubtotalAfterMinCents: number;
  cadDesignCents: number;
  finishingCents: number;
  rushSurchargeCents: number;
  specialOrderSurchargeCents: number;
  totalProcurementCostCents: number;
  subtotalBeforeDiscountCents: number;
  promoCode?: string;
  promoDiscountCents?: number;
  discountCents: number;
  manualAdjustmentCents: number;
  manualAdjustmentReason: string;
  taxableSubtotalCents: number;
  gstCents: number;
  pstCents: number;
  taxTotalCents: number;
  grandTotalCents: number;
  depositCents: number;
  depositReason: string;
  balanceAtPickupCents: number;
  turnaroundMinDays: number;
  turnaroundMaxDays: number;
  inventoryReserveByMaterial: InventoryReserveEntry[];
  warnings: PricingWarning[];
}

export function sumBreakdownGrams(breakdown?: Partial<FilamentBreakdown>): number {
  if (!breakdown) return 0;
  return (
    (breakdown.modelGrams ?? 0) +
    (breakdown.supportGrams ?? 0) +
    (breakdown.supportInterfaceGrams ?? 0) +
    (breakdown.flushedGrams ?? 0) +
    (breakdown.primeTowerGrams ?? 0) +
    (breakdown.brimGrams ?? 0) +
    (breakdown.otherGrams ?? 0)
  );
}

function roundGrams(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatCad(cents: number): string {
  const isNegative = cents < 0;
  const abs = Math.abs(cents);
  const formatted = (abs / 100).toLocaleString('en-CA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${isNegative ? '-' : ''}$${formatted}`;
}

export function formatDuration(totalMinutes: number): string {
  const rounded = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function calculateQuote(
  input: QuoteCalculationInput,
  rules: PricingRules,
): QuoteCalculationResult {
  const warnings: PricingWarning[] = [];
  const materialMap = new Map<string, MaterialRateRule>();
  for (const m of rules.materials) {
    materialMap.set(m.code, m);
  }

  const filamentLines: FilamentLineItemResult[] = [];
  const reserveAccumulator = new Map<string, { name: string; grams: number }>();

  let totalFilamentGrams = 0;
  let totalPrintMinutes = 0;
  let materialTotalCents = 0;
  let machineTotalCents = 0;

  input.plates.forEach((plate, plateIndex) => {
    const plateName = plate.name?.trim() || `Plate ${plateIndex + 1}`;
    const copies = Math.max(1, Math.floor(plate.copies ?? 1));
    const multiplier = plate.quantitiesAlreadyMultiplied ? 1 : copies;

    let effectivePlateMachineRateCents = rules.machineHourRateCents;
    let hasOverride = false;

    for (const item of plate.filaments) {
      let material = materialMap.get(item.materialCode);
      if (!material) {
        warnings.push({
          code: 'UNKNOWN_MATERIAL_FALLBACK',
          message: `Unknown material code "${item.materialCode}"; defaulted to PLA Basic rate.`,
        });
        material = materialMap.get('PLA_BASIC') ?? rules.materials[0]!;
      }

      if (material.machineHourRateOverrideCents !== null) {
        if (!hasOverride || material.machineHourRateOverrideCents > effectivePlateMachineRateCents) {
          effectivePlateMachineRateCents = material.machineHourRateOverrideCents;
          hasOverride = true;
        }
      }

      const breakdownSum = sumBreakdownGrams(item.breakdown);
      let singleUnitGrams = 0;

      if (typeof item.totalGrams === 'number' && Number.isFinite(item.totalGrams)) {
        singleUnitGrams = Math.max(0, item.totalGrams);
        if (item.breakdown && breakdownSum > 0) {
          const tolerance = Math.max(1, singleUnitGrams * 0.02);
          if (Math.abs(breakdownSum - singleUnitGrams) > tolerance) {
            warnings.push({
              code: 'COMPONENT_SUM_MISMATCH',
              message: `${plateName} (${material.name}): reported total (${roundGrams(singleUnitGrams)} g) differs from component sum (${roundGrams(breakdownSum)} g). Using total grams to avoid double-counting.`,
            });
          }
        }
      } else {
        singleUnitGrams = Math.max(0, breakdownSum);
      }

      const effectiveGrams = roundGrams(singleUnitGrams * multiplier);
      const costCents = Math.round((effectiveGrams / 100) * material.ratePer100gCents);

      let scaledBreakdown: Partial<FilamentBreakdown> | undefined;
      if (item.breakdown && breakdownSum > 0) {
        const b = item.breakdown;
        scaledBreakdown = {};
        if (b.modelGrams) scaledBreakdown.modelGrams = roundGrams(b.modelGrams * multiplier);
        if (b.supportGrams) scaledBreakdown.supportGrams = roundGrams(b.supportGrams * multiplier);
        if (b.supportInterfaceGrams) {
          scaledBreakdown.supportInterfaceGrams = roundGrams(b.supportInterfaceGrams * multiplier);
        }
        if (b.flushedGrams) scaledBreakdown.flushedGrams = roundGrams(b.flushedGrams * multiplier);
        if (b.primeTowerGrams) scaledBreakdown.primeTowerGrams = roundGrams(b.primeTowerGrams * multiplier);
        if (b.brimGrams) scaledBreakdown.brimGrams = roundGrams(b.brimGrams * multiplier);
        if (b.otherGrams) scaledBreakdown.otherGrams = roundGrams(b.otherGrams * multiplier);
      }

      filamentLines.push({
        plateIndex,
        plateName,
        materialCode: material.code,
        materialName: material.name,
        colourName: item.colourName,
        ratePer100gCents: material.ratePer100gCents,
        singleUnitGrams: roundGrams(singleUnitGrams),
        effectiveGrams,
        costCents,
        ...(scaledBreakdown ? { breakdown: scaledBreakdown } : {}),
      });

      totalFilamentGrams += effectiveGrams;
      materialTotalCents += costCents;

      const existing = reserveAccumulator.get(material.code);
      if (existing) {
        existing.grams += effectiveGrams;
      } else {
        reserveAccumulator.set(material.code, { name: material.name, grams: effectiveGrams });
      }
    }

    const effectivePlateMinutes = Math.max(0, plate.printTimeMinutes) * multiplier;
    totalPrintMinutes += effectivePlateMinutes;
    machineTotalCents += Math.round((effectivePlateMinutes / 60) * effectivePlateMachineRateCents);
  });

  totalFilamentGrams = roundGrams(totalFilamentGrams);
  totalPrintMinutes = Math.round(totalPrintMinutes);

  const hasPrintWork = totalFilamentGrams > 0 || totalPrintMinutes > 0;
  if (!hasPrintWork && !(input.cadDesignHours && input.cadDesignHours > 0) && !(input.finishingHours && input.finishingHours > 0)) {
    warnings.push({
      code: 'NO_SLICER_DATA',
      message: 'No filament consumption or print time entered; quote requires slicing review.',
    });
  }

  const printSubtotalBeforeMinCents = materialTotalCents + machineTotalCents;
  let minimumOrderAdjustmentCents = 0;
  if (hasPrintWork && printSubtotalBeforeMinCents < rules.minimumOrderCents) {
    minimumOrderAdjustmentCents = rules.minimumOrderCents - printSubtotalBeforeMinCents;
    warnings.push({
      code: 'MINIMUM_ORDER_APPLIED',
      message: `Minimum order of ${formatCad(rules.minimumOrderCents)} applied.`,
    });
  }
  const printSubtotalAfterMinCents = printSubtotalBeforeMinCents + minimumOrderAdjustmentCents;

  const cadDesignHours = Math.max(0, input.cadDesignHours ?? 0);
  const finishingHours = Math.max(0, input.finishingHours ?? 0);
  const cadDesignCents = Math.round(cadDesignHours * rules.cadDesignHourlyCents);
  const finishingCents = Math.round(finishingHours * rules.finishingHourlyCents);

  const rushSurchargeCents = input.isRush
    ? Math.round((printSubtotalAfterMinCents + finishingCents) * (rules.rushSurchargePercent / 100))
    : 0;

  const specialOrderLines: SpecialOrderLineItemResult[] = [];
  let specialOrderSurchargeCents = 0;
  let totalProcurementCostCents = 0;

  for (const so of input.specialOrders ?? []) {
    const spoolsRequired = Math.max(1, Math.floor(so.spoolsRequired));
    const totalWeightGrams = Math.max(1, so.spoolWeightGrams) * spoolsRequired;
    const spoolTotalCostCents = Math.max(0, so.spoolRetailCostCents) * spoolsRequired;
    const shippingAndTaxCents = Math.max(0, so.supplierShippingCents) + Math.max(0, so.supplierTaxCents);
    const procurementCostCents = spoolTotalCostCents + shippingAndTaxCents;

    const consumedRatio = Math.min(1, Math.max(0, so.consumedGrams) / totalWeightGrams);
    const consumedReplacementCents = Math.round(spoolTotalCostCents * consumedRatio);
    const unusedPortionCents = Math.max(0, spoolTotalCostCents - consumedReplacementCents);

    // Apply the old minimum only to the unused share of new stock-linked orders.
    // Deposits use the actual procurement cost, never this minimum.
    const basis = AUTOMATIC_ORDER_BASIS_CENTS * spoolsRequired;
    const handlingCents = so.stockKey && so.mode === 'unused_spool_formula'
      ? Math.max(0, basis - Math.round(basis * consumedRatio) - unusedPortionCents)
      : 0;
    let surchargeCents = 0;
    if (so.mode === 'unused_spool_formula') {
      surchargeCents = unusedPortionCents + handlingCents + shippingAndTaxCents;
    } else if (so.mode === 'flat_fee' || so.mode === 'reduced_custom') {
      surchargeCents = Math.max(0, so.customSurchargeCents ?? 0) + shippingAndTaxCents;
    } else {
      surchargeCents = 0;
    }

    specialOrderLines.push({
      label: so.label?.trim() || 'Special-Order Filament',
      mode: so.mode,
      spoolTotalCostCents,
      consumedReplacementCents,
      unusedPortionCents,
      handlingCents,
      shippingAndTaxCents,
      surchargeCents,
      procurementCostCents,
    });

    specialOrderSurchargeCents += surchargeCents;
    totalProcurementCostCents += procurementCostCents;
  }

  const subtotalBeforeDiscountCents =
    printSubtotalAfterMinCents + cadDesignCents + finishingCents + rushSurchargeCents + specialOrderSurchargeCents;

  let promoDiscountCents = 0;
  let promoCode: string | undefined;
  const promoRule = input.promoRule ?? null;
  if (promoRule && promoRule.code.trim()) {
    promoCode = promoRule.code.trim().toUpperCase();
    if (promoRule.discountType === 'percent') {
      const pct = Math.min(100, Math.max(0, promoRule.discountPercent ?? 0));
      promoDiscountCents = Math.round(subtotalBeforeDiscountCents * (pct / 100));
    } else if (promoRule.discountType === 'fixed_cents') {
      promoDiscountCents = Math.max(0, Math.floor(promoRule.discountFixedCents ?? 0));
    } else if (promoRule.discountType === 'friends_cost') {
      const matPct = Math.min(100, Math.max(0, promoRule.friendsMaterialPercent ?? 25));
      const friendsMachineRate = Math.max(0, Math.floor(promoRule.friendsMachineHourCents ?? 0));
      const waiveMin = promoRule.friendsWaiveMinimum ?? true;

      let friendsMaterialCents = 0;
      for (const line of filamentLines) {
        const friendsRatePer100g = Math.round(line.ratePer100gCents * (matPct / 100));
        friendsMaterialCents += Math.round((line.effectiveGrams / 100) * friendsRatePer100g);
      }
      const friendsMachineCents = Math.round((totalPrintMinutes / 60) * friendsMachineRate);
      const friendsPrintBeforeMin = friendsMaterialCents + friendsMachineCents;
      const friendsMinAdj =
        !waiveMin && hasPrintWork && friendsPrintBeforeMin < rules.minimumOrderCents
          ? rules.minimumOrderCents - friendsPrintBeforeMin
          : 0;
      const friendsPrintAfterMin = friendsPrintBeforeMin + friendsMinAdj;
      const friendsRushCents = input.isRush
        ? Math.round((friendsPrintAfterMin + finishingCents) * (rules.rushSurchargePercent / 100))
        : 0;
      const friendsSubtotal =
        friendsPrintAfterMin + cadDesignCents + finishingCents + friendsRushCents + specialOrderSurchargeCents;
      promoDiscountCents = Math.max(0, subtotalBeforeDiscountCents - friendsSubtotal);
    }
    promoDiscountCents = Math.min(subtotalBeforeDiscountCents, promoDiscountCents);
  }

  const remainingAfterPromo = Math.max(0, subtotalBeforeDiscountCents - promoDiscountCents);
  const discountPercent = Math.min(100, Math.max(0, input.discountPercent ?? 0));
  const discountFromPercent = Math.round(remainingAfterPromo * (discountPercent / 100));
  const discountFixed = Math.max(0, Math.floor(input.discountFixedCents ?? 0));
  const discountCents = Math.min(
    subtotalBeforeDiscountCents,
    promoDiscountCents + discountFromPercent + discountFixed,
  );

  const rawManualAdj =
    typeof input.manualAdjustmentCents === 'number' && Number.isFinite(input.manualAdjustmentCents)
      ? Math.trunc(input.manualAdjustmentCents)
      : 0;
  const manualAdjustmentCents = Math.max(-10_000_000, Math.min(10_000_000, rawManualAdj));
  const manualAdjustmentReason = (input.manualAdjustmentReason ?? '').trim().slice(0, 300);

  const taxableSubtotalCents = Math.max(
    0,
    subtotalBeforeDiscountCents - discountCents + manualAdjustmentCents,
  );

  // BC PST is non-compounded: both GST and PST apply independently to taxableSubtotalCents.
  const gstCents = rules.gstEnabled ? Math.round(taxableSubtotalCents * (rules.gstRatePercent / 100)) : 0;
  const pstCents = rules.pstEnabled ? Math.round(taxableSubtotalCents * (rules.pstRatePercent / 100)) : 0;
  const taxTotalCents = gstCents + pstCents;
  const grandTotalCents = taxableSubtotalCents + taxTotalCents;

  if (totalProcurementCostCents > grandTotalCents) {
    warnings.push({
      code: 'PROCUREMENT_EXCEEDS_TOTAL',
      message: `Special-order procurement cost (${formatCad(totalProcurementCostCents)}) exceeds order total (${formatCad(grandTotalCents)}). Review pricing before approving.`,
    });
  }

  let depositCents = 0;
  let depositReason = 'No deposit required';

  if (grandTotalCents > 0) {
    const candidates: Array<{ amount: number; reason: string }> = [
      {
        amount: Math.max(
          Math.round(grandTotalCents * (rules.standardDepositPercent / 100)),
          rules.standardDepositMinCents,
        ),
        reason: `Standard (${rules.standardDepositPercent}% or ${formatCad(rules.standardDepositMinCents)} min)`,
      },
    ];

    if (specialOrderLines.length > 0 || input.stockStatus === 'special_order') {
      candidates.push({
        amount: Math.max(
          Math.round(grandTotalCents * (rules.specialOrderDepositPercent / 100)),
          totalProcurementCostCents,
        ),
        reason: `Special-order filament (${rules.specialOrderDepositPercent}% or procurement cost)`,
      });
    }

    if (cadDesignHours > 0) {
      candidates.push({
        amount: Math.round(grandTotalCents * (rules.cadDepositPercent / 100)),
        reason: `Custom CAD design (${rules.cadDepositPercent}%)`,
      });
    }

    if (input.isRush) {
      candidates.push({
        amount: Math.round(grandTotalCents * (rules.rushDepositPercent / 100)),
        reason: `Rush order (${rules.rushDepositPercent}%)`,
      });
    }

    let best = candidates[0]!;
    for (const c of candidates) {
      if (c.amount > best.amount) {
        best = c;
      }
    }
    depositCents = Math.min(best.amount, grandTotalCents);
    depositReason = best.reason;
  }

  const balanceAtPickupCents = Math.max(0, grandTotalCents - depositCents);

  let effectiveStockStatus = input.stockStatus ?? 'in_stock';
  if (specialOrderLines.length > 0) {
    effectiveStockStatus = 'special_order';
  }

  let turnaroundMinDays = rules.inStockMinDays;
  let turnaroundMaxDays = rules.inStockMaxDays;
  if (effectiveStockStatus === 'special_order') {
    turnaroundMinDays = rules.specialOrderMinDays;
    turnaroundMaxDays = rules.specialOrderMaxDays;
  } else if (effectiveStockStatus === 'insufficient_stock') {
    turnaroundMinDays = rules.insufficientStockMinDays;
    turnaroundMaxDays = rules.insufficientStockMaxDays;
  }

  const inventoryReserveByMaterial: InventoryReserveEntry[] = [];
  for (const [materialCode, entry] of reserveAccumulator.entries()) {
    const estimatedGrams = roundGrams(entry.grams);
    const totalRequiredGrams = Math.ceil(estimatedGrams * (1 + rules.inventoryReservePercent / 100));
    const reserveGrams = Math.max(0, Math.round((totalRequiredGrams - estimatedGrams) * 100) / 100);
    inventoryReserveByMaterial.push({
      materialCode,
      materialName: entry.name,
      estimatedGrams,
      reserveGrams,
      totalRequiredGrams,
    });
  }

  const classification = input.classification ?? 'instant_estimate';

  return {
    classification,
    isBindingQuote: classification === 'confirmed_order' || classification === 'reviewed_quote',
    currency: 'CAD',
    filamentLines,
    specialOrderLines,
    totalFilamentGrams,
    totalPrintMinutes,
    materialTotalCents,
    machineTotalCents,
    printSubtotalBeforeMinCents,
    minimumOrderAdjustmentCents,
    printSubtotalAfterMinCents,
    cadDesignCents,
    finishingCents,
    rushSurchargeCents,
    specialOrderSurchargeCents,
    totalProcurementCostCents,
    subtotalBeforeDiscountCents,
    ...(promoCode ? { promoCode, promoDiscountCents } : {}),
    discountCents,
    manualAdjustmentCents,
    manualAdjustmentReason,
    taxableSubtotalCents,
    gstCents,
    pstCents,
    taxTotalCents,
    grandTotalCents,
    depositCents,
    depositReason,
    balanceAtPickupCents,
    turnaroundMinDays,
    turnaroundMaxDays,
    inventoryReserveByMaterial,
    warnings,
  };
}
