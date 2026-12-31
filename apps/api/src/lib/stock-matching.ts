import {
  DEFAULT_FINANCE_SETTINGS,
  LOW_STOCK_THRESHOLD_G,
  calculateDepreciationPerHourCents,
  calculateEstimatedJobProfitability,
  calculateFilamentCostCents,
  classifyProductAvailability,
  sumBreakdownGrams,
  type EstimatedJobProfitabilityResult,
  type PricingRules,
  type QuoteCalculationInput,
  type QuoteCalculationResult,
} from '@cv3dp/core';
import { getBusinessSettings } from './seed.ts';

export type StockStatus = 'in_stock' | 'insufficient_stock' | 'special_order';

export interface CatalogueProductStockRow {
  id: number;
  manufacturer: string;
  material_code: string;
  colour_name: string;
  nominal_weight_g: number;
  retail_price_cad_cents?: number | null;
  special_orderable?: number;
  is_active?: number;
  physical_g?: number;
  reserved_g?: number;
}

export interface InventoryCheckLine {
  plateIndex: number;
  plateName: string;
  materialCode: string;
  colourName?: string;
  matchedProductId: number | null;
  matchedProductName: string | null;
  estimatedGrams: number;
  lineRequiredGrams: number;
  requiredGrams: number;
  aggregatedRequiredGrams: number;
  availableGrams: number;
  shortfallGrams: number;
  nominalWeightG: number;
  retailPriceCadCents: number | null;
  suggestedSpoolsToOrder: number;
  status: StockStatus;
  requiresVariantSelection?: boolean;
}

export interface PrinterCompatibilityResult {
  id: number;
  code: string;
  name: string;
  isEnclosed: boolean;
  amsModel: string | null;
  compatible: boolean;
  reasons: string[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Exact catalogue variant matching (P0-4).
 * - When an explicit productId is provided, only that exact product ID is returned (never substitute).
 * - When only a colourName is provided, require an exact match on colour_name or "Manufacturer colour_name"
 *   for the requested materialCode (no loose substring `.includes()` matching, no fallback to another colour).
 * - When neither is provided, return null so callers never silently guess a colour variant.
 */
export function matchExactCatalogueProduct<T extends CatalogueProductStockRow>(
  products: readonly T[],
  byId: ReadonlyMap<number, T>,
  query: {
    explicitProductId?: number | null;
    materialCode: string;
    colourName?: string | null;
  },
): T | null {
  if (
    typeof query.explicitProductId === 'number' &&
    Number.isInteger(query.explicitProductId) &&
    query.explicitProductId > 0
  ) {
    return byId.get(query.explicitProductId) ?? null;
  }

  const colourLower = (query.colourName ?? '').trim().toLowerCase();
  if (!colourLower) {
    return null;
  }

  const exactMatch = products.find((p) => {
    if (p.material_code !== query.materialCode) return false;
    const baseColour = p.colour_name.trim().toLowerCase();
    const fullColour = `${p.manufacturer} ${p.colour_name}`.trim().toLowerCase();
    return baseColour === colourLower || fullColour === colourLower;
  });

  return exactMatch ?? null;
}

const STOCK_STATUS_RANK: Record<StockStatus, number> = {
  in_stock: 0,
  insufficient_stock: 1,
  special_order: 2,
};

/**
 * Resolves the strictest applicable stock status across explicit special-order rows,
 * requested status, and live database stock checks (P0-2).
 */
export function resolveEffectiveStockStatus(
  requestedStatus: StockStatus | undefined,
  detectedOverallStockStatus: StockStatus,
  specialOrders?: readonly unknown[],
): StockStatus {
  if (specialOrders && specialOrders.length > 0) {
    return 'special_order';
  }
  const req = requestedStatus ?? 'in_stock';
  return STOCK_STATUS_RANK[detectedOverallStockStatus] >= STOCK_STATUS_RANK[req]
    ? detectedOverallStockStatus
    : req;
}

export async function computeInventoryAndPrinterChecks(
  db: D1Database,
  input: QuoteCalculationInput,
  lockedRules: PricingRules,
  filamentProductIds?: Array<number | null>,
): Promise<{
  inventoryChecks: InventoryCheckLine[];
  overallStockStatus: StockStatus;
  printerCompatibility: PrinterCompatibilityResult[];
}> {
  const [productsRes, printersRes] = await Promise.all([
    db
      .prepare(
        `SELECT p.id, p.manufacturer, p.material_code, p.colour_name, p.nominal_weight_g,
                p.retail_price_cad_cents, p.special_orderable, p.is_active,
                COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.remaining_g ELSE 0 END), 0) as physical_g,
                COALESCE(SUM(CASE WHEN s.status = 'active' THEN s.reserved_g ELSE 0 END), 0) as reserved_g
         FROM filament_products p
         LEFT JOIN spools s ON s.product_id = p.id AND s.status = 'active'
         WHERE p.is_active = 1
         GROUP BY p.id`,
      )
      .all<CatalogueProductStockRow>(),
    db
      .prepare(
        `SELECT id, code, name, is_enclosed, ams_model, supported_materials_json
         FROM printers ORDER BY id ASC`,
      )
      .all<{
        id: number;
        code: string;
        name: string;
        is_enclosed: number;
        ams_model: string | null;
        supported_materials_json: string;
      }>(),
  ]);

  const products = productsRes.results ?? [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const reserveFactor = 1 + lockedRules.inventoryReservePercent / 100;

  interface ResolvedLine {
    plateIndex: number;
    plateName: string;
    materialCode: string;
    colourName?: string;
    matched: CatalogueProductStockRow | null;
    estimatedGrams: number;
    lineRequiredGrams: number;
    groupKey: string;
    requiresVariantSelection: boolean;
  }

  const resolvedLines: ResolvedLine[] = [];
  const groupTotals = new Map<string, number>();
  let flatIdx = 0;

  input.plates.forEach((plate, plateIndex) => {
    const plateName = plate.name?.trim() || `Plate ${plateIndex + 1}`;
    const copies = Math.max(1, Math.floor(plate.copies ?? 1));
    const multiplier = plate.quantitiesAlreadyMultiplied ? 1 : copies;

    for (const item of plate.filaments) {
      const explicitPid =
        (filamentProductIds?.[flatIdx] ?? null) ??
        (typeof item.productId === 'number' && item.productId > 0 ? item.productId : null);
      flatIdx += 1;

      const breakdownSum = sumBreakdownGrams(item.breakdown);
      const baseGrams =
        typeof item.totalGrams === 'number' && Number.isFinite(item.totalGrams)
          ? Math.max(0, item.totalGrams)
          : Math.max(0, breakdownSum);
      const estimatedGrams = round2(baseGrams * multiplier);
      const lineRequiredGrams = Math.ceil(estimatedGrams * reserveFactor);

      const matched = matchExactCatalogueProduct(products, byId, {
        explicitProductId: explicitPid,
        materialCode: item.materialCode,
        colourName: item.colourName,
      });

      const colourLower = (item.colourName ?? '').trim().toLowerCase();
      let groupKey: string;
      let requiresVariantSelection = false;
      if (matched) {
        groupKey = `pid:${matched.id}`;
      } else if (colourLower) {
        groupKey = `unmatched:${item.materialCode}::${colourLower}`;
      } else {
        groupKey = `any:${item.materialCode}`;
        requiresVariantSelection = true;
      }

      groupTotals.set(groupKey, round2((groupTotals.get(groupKey) ?? 0) + estimatedGrams));

      resolvedLines.push({
        plateIndex,
        plateName,
        materialCode: item.materialCode,
        colourName: item.colourName,
        matched,
        estimatedGrams,
        lineRequiredGrams,
        groupKey,
        requiresVariantSelection,
      });
    }
  });

  const inventoryChecks: InventoryCheckLine[] = resolvedLines.map((line) => {
    const groupEstimatedGrams = groupTotals.get(line.groupKey) ?? line.estimatedGrams;
    const aggregatedRequiredGrams = Math.ceil(groupEstimatedGrams * reserveFactor);

    if (line.matched) {
      const matched = line.matched;
      const avail = classifyProductAvailability({
        isActive: (matched.is_active ?? 1) === 1,
        specialOrderable: (matched.special_orderable ?? 1) === 1,
        physicalGrams: Number(matched.physical_g || 0),
        reservedGrams: Number(matched.reserved_g || 0),
        lowStockThresholdG: LOW_STOCK_THRESHOLD_G,
      });
      const availableGrams = avail.availableGrams;
      const shortfallGrams = Math.max(0, round2(aggregatedRequiredGrams - availableGrams));
      const nominalWeightG = matched.nominal_weight_g || 1000;
      const suggestedSpoolsToOrder =
        shortfallGrams > 0 ? Math.max(1, Math.ceil(shortfallGrams / nominalWeightG)) : 0;

      let lineStatus: StockStatus;
      if (shortfallGrams <= 0) {
        lineStatus = 'in_stock';
      } else if (availableGrams <= 0 && (matched.special_orderable ?? 1) === 1) {
        lineStatus = 'special_order';
      } else {
        lineStatus = 'insufficient_stock';
      }

      return {
        plateIndex: line.plateIndex,
        plateName: line.plateName,
        materialCode: line.materialCode,
        colourName: line.colourName,
        matchedProductId: matched.id,
        matchedProductName: `${matched.manufacturer} ${matched.colour_name}`,
        estimatedGrams: line.estimatedGrams,
        lineRequiredGrams: line.lineRequiredGrams,
        requiredGrams: aggregatedRequiredGrams,
        aggregatedRequiredGrams,
        availableGrams,
        shortfallGrams,
        nominalWeightG,
        retailPriceCadCents: matched.retail_price_cad_cents ?? null,
        suggestedSpoolsToOrder,
        status: lineStatus,
        requiresVariantSelection: false,
      };
    }

    // Unmatched specified colour (never substitute another colour!)
    if (!line.requiresVariantSelection) {
      const shortfallGrams = aggregatedRequiredGrams;
      return {
        plateIndex: line.plateIndex,
        plateName: line.plateName,
        materialCode: line.materialCode,
        colourName: line.colourName,
        matchedProductId: null,
        matchedProductName: null,
        estimatedGrams: line.estimatedGrams,
        lineRequiredGrams: line.lineRequiredGrams,
        requiredGrams: aggregatedRequiredGrams,
        aggregatedRequiredGrams,
        availableGrams: 0,
        shortfallGrams,
        nominalWeightG: 1000,
        retailPriceCadCents: null,
        suggestedSpoolsToOrder: shortfallGrams > 0 ? Math.max(1, Math.ceil(shortfallGrams / 1000)) : 0,
        status: 'special_order',
        requiresVariantSelection: false,
      };
    }

    // Unspecified colour: report informational material pool and flag variant selection required
    const sameMatPool = products.filter((p) => p.material_code === line.materialCode);
    const poolAvail = sameMatPool.reduce(
      (acc, p) => acc + Math.max(0, Number(p.physical_g || 0) - Number(p.reserved_g || 0)),
      0,
    );
    const availableGrams = Math.round(poolAvail * 10) / 10;
    const shortfallGrams = Math.max(0, round2(aggregatedRequiredGrams - availableGrams));
    const lineStatus: StockStatus = shortfallGrams <= 0 ? 'in_stock' : 'insufficient_stock';

    return {
      plateIndex: line.plateIndex,
      plateName: line.plateName,
      materialCode: line.materialCode,
      colourName: line.colourName,
      matchedProductId: null,
      matchedProductName: null,
      estimatedGrams: line.estimatedGrams,
      lineRequiredGrams: line.lineRequiredGrams,
      requiredGrams: aggregatedRequiredGrams,
      aggregatedRequiredGrams,
      availableGrams,
      shortfallGrams,
      nominalWeightG: 1000,
      retailPriceCadCents: null,
      suggestedSpoolsToOrder: shortfallGrams > 0 ? Math.max(1, Math.ceil(shortfallGrams / 1000)) : 0,
      status: lineStatus,
      requiresVariantSelection: true,
    };
  });

  let overallStockStatus: StockStatus = 'in_stock';
  if (inventoryChecks.some((c) => c.status === 'special_order')) {
    overallStockStatus = 'special_order';
  } else if (inventoryChecks.some((c) => c.status === 'insufficient_stock')) {
    overallStockStatus = 'insufficient_stock';
  }

  const matRuleMap = new Map(lockedRules.materials.map((m) => [m.code, m]));
  const usedMaterialCodes = Array.from(
    new Set(input.plates.flatMap((p) => p.filaments.map((f) => f.materialCode))),
  );
  const maxColoursOnPlate = Math.max(1, ...input.plates.map((p) => p.filaments.length));

  const printerCompatibility: PrinterCompatibilityResult[] = (printersRes.results ?? []).map((pr) => {
    const supported = new Set(JSON.parse(pr.supported_materials_json) as string[]);
    const reasons: string[] = [];
    for (const code of usedMaterialCodes) {
      const rule = matRuleMap.get(code);
      if (rule?.requiresEnclosure && pr.is_enclosed !== 1) {
        reasons.push(`${rule.name} requires an enclosed heated chamber.`);
      }
      if (supported.size > 0 && !supported.has(code)) {
        reasons.push(`${rule?.name ?? code} is not listed as supported on ${pr.name}.`);
      }
    }
    if (maxColoursOnPlate > 1 && !pr.ams_model) {
      reasons.push(`Multi-colour plate (${maxColoursOnPlate} filaments) has no AMS attached.`);
    }
    return {
      id: pr.id,
      code: pr.code,
      name: pr.name,
      isEnclosed: pr.is_enclosed === 1,
      amsModel: pr.ams_model,
      compatible: reasons.length === 0,
      reasons,
    };
  });

  return { inventoryChecks, overallStockStatus, printerCompatibility };
}

/**
 * Owner-only private estimated cost & margin preview for any quote (never returned on /api/public/*).
 */
export async function computeQuoteEstimatedProfitability(
  db: D1Database,
  result: QuoteCalculationResult,
  input: QuoteCalculationInput | null,
  inventoryChecks: InventoryCheckLine[],
  assignedPrinterId: number | null,
): Promise<EstimatedJobProfitabilityResult> {
  const [settings, printersRes] = await Promise.all([
    getBusinessSettings(db),
    db
      .prepare(
        `SELECT id, watts_estimate, purchase_cost_cents, useful_hours, residual_value_cents
         FROM printers
         ORDER BY id ASC`,
      )
      .all<{
        id: number;
        watts_estimate: number;
        purchase_cost_cents: number;
        useful_hours: number;
        residual_value_cents: number;
      }>(),
  ]);

  const finance = settings.finance ?? DEFAULT_FINANCE_SETTINGS;
  const printers = printersRes.results ?? [];
  const chosenPrinter =
    (assignedPrinterId ? printers.find((p) => p.id === assignedPrinterId) : undefined) ??
    printers[0];

  const defaultRetailPerKg = finance.defaultFilamentReplacementCentsPerKg;
  let filamentRetailCostCents = 0;

  if (inventoryChecks.length > 0) {
    for (const line of inventoryChecks) {
      const spoolCost =
        line.retailPriceCadCents && line.retailPriceCadCents > 0
          ? line.retailPriceCadCents
          : Math.round(defaultRetailPerKg * (line.nominalWeightG || 1000) / 1000);
      filamentRetailCostCents += calculateFilamentCostCents(
        line.estimatedGrams,
        spoolCost,
        line.nominalWeightG || 1000,
      );
    }
  } else {
    filamentRetailCostCents = calculateFilamentCostCents(
      result.totalFilamentGrams,
      defaultRetailPerKg,
      1000,
    );
  }

  const depreciationPerHourCents = chosenPrinter
    ? calculateDepreciationPerHourCents(
        Number(chosenPrinter.purchase_cost_cents || 0),
        Number(chosenPrinter.residual_value_cents || 0),
        Number(chosenPrinter.useful_hours || 0),
      )
    : 0;

  const extraLabourHours = (input?.cadDesignHours ?? 0) + (input?.finishingHours ?? 0);
  const labourMinutes = Math.round(extraLabourHours * 60 + 20); // base 20 min studio review/slicing/pickup
  const revenueCents = Math.max(0, result.taxableSubtotalCents);

  return calculateEstimatedJobProfitability({
    revenueCents,
    // Conservative job margin if none of the leftover spool is ever resold.
    // The consumed portion is already included in the filament line.
    directOtherCostsCents: result.specialOrderLines.reduce(
      (sum, line) => sum + line.unusedPortionCents + line.shippingAndTaxCents, 0),
    filamentActualCostCents: filamentRetailCostCents,
    filamentRetailCostCents,
    printMinutes: result.totalPrintMinutes,
    wattsEstimate: chosenPrinter ? Number(chosenPrinter.watts_estimate || 150) : 150,
    electricityRateCentsPerKwh: finance.electricityRateCentsPerKwh,
    depreciationPerHourCents,
    failedPrintContingencyPercent: finance.failedPrintContingencyPercent,
    labourMinutes,
    labourHourlyRateCents: finance.labourHourlyRateCents,
  });
}
