import { z } from 'zod';
import { DEFAULT_FINANCE_SETTINGS, type FinanceSettings } from './defaults.ts';

export const EXPENSE_CATEGORIES = [
  'filament_purchase',
  'maintenance_parts',
  'equipment',
  'electricity_utility',
  'packaging_supplies',
  'payment_fees',
  'software_domain',
  'marketing',
  'licensing_insurance',
  'other',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  filament_purchase: 'Filament Purchase',
  maintenance_parts: 'Maintenance & Parts',
  equipment: 'Equipment & Tools',
  electricity_utility: 'Electricity & Utilities',
  packaging_supplies: 'Packaging & Supplies',
  payment_fees: 'Payment Fees',
  software_domain: 'Software & Domain',
  marketing: 'Marketing & Ads',
  licensing_insurance: 'Licensing & Insurance',
  other: 'Other Operating Expense',
};

export const EXPENSE_PAYMENT_METHODS = [
  'card',
  'interac_etransfer',
  'cash',
  'bank_transfer',
  'other',
] as const;

export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];

export const EXPENSE_PAYMENT_METHOD_LABELS: Record<ExpensePaymentMethod, string> = {
  card: 'Credit / Debit Card',
  interac_etransfer: 'Interac e-Transfer',
  cash: 'Cash',
  bank_transfer: 'Bank Transfer',
  other: 'Other',
};

export const MAINTENANCE_COMPONENT_TYPES = [
  'nozzle',
  'hotend',
  'build_plate',
  'extruder',
  'ptfe_tubing',
  'lubrication',
  'ams_component',
  'belt_motion',
  'fan_cooling',
  'other',
] as const;

export type MaintenanceComponentType = (typeof MAINTENANCE_COMPONENT_TYPES)[number];

export const MAINTENANCE_COMPONENT_LABELS: Record<MaintenanceComponentType, string> = {
  nozzle: 'Nozzle',
  hotend: 'Hotend Assembly',
  build_plate: 'Build Plate',
  extruder: 'Extruder Gears / Unit',
  ptfe_tubing: 'PTFE Tubing',
  lubrication: 'Lubrication / Grease',
  ams_component: 'AMS / AMS 2 Pro Component',
  belt_motion: 'Belts & Motion System',
  fan_cooling: 'Fan / Cooling',
  other: 'Other Maintenance',
};

export const LABOUR_TASK_TYPES = [
  'file_review',
  'slicing',
  'customer_communication',
  'printer_prep',
  'support_removal',
  'finishing',
  'quality_inspection',
  'pickup_coordination',
  'other',
] as const;

export type LabourTaskType = (typeof LABOUR_TASK_TYPES)[number];

export const LABOUR_TASK_LABELS: Record<LabourTaskType, string> = {
  file_review: 'File Review',
  slicing: 'Bambu Studio Slicing',
  customer_communication: 'Customer Communication',
  printer_prep: 'Printer Prep & Plate Clean',
  support_removal: 'Support Removal',
  finishing: 'Finishing & Assembly',
  quality_inspection: 'Quality Inspection',
  pickup_coordination: 'Pickup Coordination',
  other: 'Other Hands-On Work',
};

export const REPORT_PERIODS = [
  'daily',
  'weekly',
  'monthly',
  'annual',
  'all_time',
  'custom',
] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export function calculateDepreciationPerHourCents(
  purchaseCostCents: number,
  residualValueCents: number,
  usefulHours: number,
): number {
  if (!Number.isFinite(usefulHours) || usefulHours <= 0) return 0;
  const netCost = Math.max(0, purchaseCostCents - residualValueCents);
  if (netCost === 0) return 0;
  return Math.round(netCost / usefulHours);
}

export function calculateElectricityCostCents(
  wattsEstimate: number,
  printMinutes: number,
  rateCentsPerKwh: number,
): number {
  if (
    !Number.isFinite(wattsEstimate) ||
    !Number.isFinite(printMinutes) ||
    !Number.isFinite(rateCentsPerKwh) ||
    wattsEstimate <= 0 ||
    printMinutes <= 0 ||
    rateCentsPerKwh <= 0
  ) {
    return 0;
  }
  return Math.round((wattsEstimate / 1000) * (printMinutes / 60) * rateCentsPerKwh);
}

export function calculateFilamentCostCents(
  grams: number,
  costPerSpoolCents: number,
  nominalWeightG = 1000,
): number {
  if (
    !Number.isFinite(grams) ||
    !Number.isFinite(costPerSpoolCents) ||
    !Number.isFinite(nominalWeightG) ||
    grams <= 0 ||
    costPerSpoolCents <= 0 ||
    nominalWeightG <= 0
  ) {
    return 0;
  }
  return Math.round((grams / nominalWeightG) * costPerSpoolCents);
}

export function calculateLabourCostCents(minutes: number, hourlyRateCents: number): number {
  if (!Number.isFinite(minutes) || !Number.isFinite(hourlyRateCents) || minutes <= 0 || hourlyRateCents <= 0) {
    return 0;
  }
  return Math.round((minutes / 60) * hourlyRateCents);
}

function roundPercent(numerator: number, denominator: number): number {
  if (!Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export interface EstimatedJobProfitabilityInput {
  revenueCents: number;
  filamentActualCostCents: number;
  filamentRetailCostCents: number;
  printMinutes: number;
  wattsEstimate: number;
  electricityRateCentsPerKwh: number;
  depreciationPerHourCents: number;
  failedPrintContingencyPercent: number;
  labourMinutes: number;
  labourHourlyRateCents: number;
  paymentFeesCents?: number;
  directOtherCostsCents?: number;
}

export interface EstimatedJobProfitabilityResult {
  revenueCents: number;
  filamentActualCostCents: number;
  filamentRetailCostCents: number;
  electricityCostCents: number;
  depreciationCostCents: number;
  failedPrintContingencyCents: number;
  labourCostCents: number;
  paymentFeesCents: number;
  directOtherCostsCents: number;
  estimatedCashCostCents: number;
  estimatedTotalEconomicCostCents: number;
  estimatedCashProfitCents: number;
  estimatedEconomicProfitCents: number;
  estimatedMarginPercent: number;
  profitPerMachineHourCents: number | null;
  profitPerLabourHourCents: number | null;
}

export function calculateEstimatedJobProfitability(
  input: EstimatedJobProfitabilityInput,
): EstimatedJobProfitabilityResult {
  const electricityCostCents = calculateElectricityCostCents(
    input.wattsEstimate,
    input.printMinutes,
    input.electricityRateCentsPerKwh,
  );
  const depreciationCostCents = Math.round((Math.max(0, input.printMinutes) / 60) * Math.max(0, input.depreciationPerHourCents));
  const failedPrintContingencyCents = Math.round(
    (Math.max(0, input.filamentRetailCostCents) + electricityCostCents) *
      (Math.max(0, input.failedPrintContingencyPercent) / 100),
  );
  const labourCostCents = calculateLabourCostCents(input.labourMinutes, input.labourHourlyRateCents);
  const paymentFeesCents = Math.max(0, Math.round(input.paymentFeesCents ?? 0));
  const directOtherCostsCents = Math.max(0, Math.round(input.directOtherCostsCents ?? 0));

  const estimatedCashCostCents =
    Math.max(0, Math.round(input.filamentActualCostCents)) +
    electricityCostCents +
    paymentFeesCents +
    directOtherCostsCents;

  const estimatedTotalEconomicCostCents =
    Math.max(0, Math.round(input.filamentRetailCostCents)) +
    electricityCostCents +
    depreciationCostCents +
    failedPrintContingencyCents +
    labourCostCents +
    paymentFeesCents +
    directOtherCostsCents;

  const estimatedCashProfitCents = Math.round(input.revenueCents) - estimatedCashCostCents;
  const estimatedEconomicProfitCents = Math.round(input.revenueCents) - estimatedTotalEconomicCostCents;
  const machineHours = input.printMinutes / 60;
  const labourHours = input.labourMinutes / 60;

  return {
    revenueCents: Math.round(input.revenueCents),
    filamentActualCostCents: Math.max(0, Math.round(input.filamentActualCostCents)),
    filamentRetailCostCents: Math.max(0, Math.round(input.filamentRetailCostCents)),
    electricityCostCents,
    depreciationCostCents,
    failedPrintContingencyCents,
    labourCostCents,
    paymentFeesCents,
    directOtherCostsCents,
    estimatedCashCostCents,
    estimatedTotalEconomicCostCents,
    estimatedCashProfitCents,
    estimatedEconomicProfitCents,
    estimatedMarginPercent: roundPercent(estimatedEconomicProfitCents, input.revenueCents),
    profitPerMachineHourCents:
      machineHours > 0 ? Math.round(estimatedEconomicProfitCents / machineHours) : null,
    profitPerLabourHourCents:
      labourHours > 0 ? Math.round(estimatedEconomicProfitCents / labourHours) : null,
  };
}

export interface RealizedPeriodProfitabilityInput {
  completedOrderRevenueCents: number;
  netCashCollectedCents: number;
  actualPurchaseMaterialCostCents: number;
  retailReplacementMaterialCostCents: number;
  actualFailedPrintCostCents: number;
  electricityCostCents: number;
  depreciationCostCents: number;
  maintenanceExpensesCents: number;
  filamentPurchaseCashCents: number;
  equipmentExpensesCents: number;
  paymentFeesCents: number;
  otherOperatingExpensesCents: number;
  totalRecordedExpensesCents: number;
  labourMinutes: number;
  labourCostCents: number;
  businessMachineHours: number;
}

export interface RealizedPeriodProfitabilityResult extends RealizedPeriodProfitabilityInput {
  /** Always 0 in realized reporting so contingency and actual failure waste are never double-counted. */
  contingencyCents: 0;
  actualCashProfitCents: number;
  operatingProfitBeforeLabourCents: number;
  economicProfitCents: number;
  cashMarginPercent: number;
  economicMarginPercent: number;
  profitPerMachineHourCents: number | null;
  profitPerLabourHourCents: number | null;
}

export function calculateRealizedPeriodProfitability(
  input: RealizedPeriodProfitabilityInput,
): RealizedPeriodProfitabilityResult {
  const actualCashProfitCents =
    Math.round(input.netCashCollectedCents) - Math.round(input.totalRecordedExpensesCents);

  // Strictly excludes failed-print contingency — uses actualFailedPrintCostCents only.
  const operatingProfitBeforeLabourCents =
    Math.round(input.completedOrderRevenueCents) -
    Math.round(input.retailReplacementMaterialCostCents) -
    Math.round(input.actualFailedPrintCostCents) -
    Math.round(input.electricityCostCents) -
    Math.round(input.maintenanceExpensesCents) -
    Math.round(input.paymentFeesCents) -
    Math.round(input.otherOperatingExpensesCents);

  const economicProfitCents =
    operatingProfitBeforeLabourCents -
    Math.round(input.depreciationCostCents) -
    Math.round(input.labourCostCents);

  const labourHours = input.labourMinutes / 60;

  return {
    ...input,
    contingencyCents: 0,
    actualCashProfitCents,
    operatingProfitBeforeLabourCents,
    economicProfitCents,
    cashMarginPercent: roundPercent(actualCashProfitCents, input.netCashCollectedCents),
    economicMarginPercent: roundPercent(economicProfitCents, input.completedOrderRevenueCents),
    profitPerMachineHourCents:
      input.businessMachineHours > 0
        ? Math.round(economicProfitCents / input.businessMachineHours)
        : null,
    profitPerLabourHourCents:
      labourHours > 0 ? Math.round(economicProfitCents / labourHours) : null,
  };
}

export type TaxThresholdStatus = 'ok' | 'warning' | 'exceeded';

export interface TaxThresholdEvaluation {
  label: string;
  trailingRevenueCents: number;
  warningCents: number;
  thresholdCents: number;
  percentOfThreshold: number;
  remainingUntilThresholdCents: number;
  status: TaxThresholdStatus;
  guidance: string;
}

export interface TaxThresholdsReport {
  trailing12MonthRevenueCents: number;
  bcPst: TaxThresholdEvaluation;
  craGst: TaxThresholdEvaluation;
  disclaimer: string;
}

function evalSingleThreshold(
  label: string,
  revenueCents: number,
  warningCents: number,
  thresholdCents: number,
  guidanceOk: string,
  guidanceWarn: string,
  guidanceExceeded: string,
): TaxThresholdEvaluation {
  const safeRevenue = Math.max(0, Math.round(revenueCents));
  const safeThreshold = Math.max(1, Math.round(thresholdCents));
  const safeWarning = Math.max(0, Math.round(warningCents));
  const status: TaxThresholdStatus =
    safeRevenue >= safeThreshold ? 'exceeded' : safeRevenue >= safeWarning ? 'warning' : 'ok';
  const percentOfThreshold = Math.round((safeRevenue / safeThreshold) * 1000) / 10;
  return {
    label,
    trailingRevenueCents: safeRevenue,
    warningCents: safeWarning,
    thresholdCents: safeThreshold,
    percentOfThreshold,
    remainingUntilThresholdCents: Math.max(0, safeThreshold - safeRevenue),
    status,
    guidance:
      status === 'exceeded' ? guidanceExceeded : status === 'warning' ? guidanceWarn : guidanceOk,
  };
}

export function evaluateTaxThresholds(
  trailing12MonthRevenueCents: number,
  settings: Partial<FinanceSettings> = DEFAULT_FINANCE_SETTINGS,
): TaxThresholdsReport {
  const pstWarn = settings.pstSmallSellerWarningCents ?? DEFAULT_FINANCE_SETTINGS.pstSmallSellerWarningCents;
  const pstLimit = settings.pstSmallSellerThresholdCents ?? DEFAULT_FINANCE_SETTINGS.pstSmallSellerThresholdCents;
  const gstWarn = settings.gstSmallSupplierWarningCents ?? DEFAULT_FINANCE_SETTINGS.gstSmallSupplierWarningCents;
  const gstLimit = settings.gstSmallSupplierThresholdCents ?? DEFAULT_FINANCE_SETTINGS.gstSmallSupplierThresholdCents;

  return {
    trailing12MonthRevenueCents: Math.max(0, Math.round(trailing12MonthRevenueCents)),
    bcPst: evalSingleThreshold(
      'BC PST Small Seller',
      trailing12MonthRevenueCents,
      pstWarn,
      pstLimit,
      'Below BC PST warning threshold.',
      'Approaching $10,000 BC PST small-seller threshold — review with an accountant or BC Ministry of Finance.',
      'At or above $10,000 trailing 12-month sales — confirm BC PST registration requirements promptly.',
    ),
    craGst: evalSingleThreshold(
      'Federal GST Small Supplier',
      trailing12MonthRevenueCents,
      gstWarn,
      gstLimit,
      'Below CRA GST small-supplier warning threshold.',
      'Approaching $30,000 CRA GST small-supplier threshold — plan ahead with an accountant.',
      'At or above $30,000 trailing 12-month revenue — confirm federal GST/HST registration requirements with CRA.',
    ),
    disclaimer:
      'Informational estimate only — verify provincial BC PST and federal GST registration obligations with an accountant or BC Ministry of Finance / CRA.',
  };
}

export interface ReportDateRange {
  period: ReportPeriod;
  label: string;
  startDate: string;
  endDate: string;
  startIso: string;
  endIso: string;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function resolveReportDateRange(
  period: ReportPeriod,
  customStart?: string,
  customEnd?: string,
  nowIso = new Date().toISOString(),
): ReportDateRange {
  const now = new Date(nowIso);
  const safeNow = Number.isNaN(now.getTime()) ? new Date() : now;
  const y = safeNow.getUTCFullYear();
  const m = safeNow.getUTCMonth();
  const day = safeNow.getUTCDate();
  const todayStr = toIsoDate(safeNow);

  if (period === 'daily') {
    return {
      period,
      label: `Today (${todayStr})`,
      startDate: todayStr,
      endDate: todayStr,
      startIso: `${todayStr}T00:00:00.000Z`,
      endIso: `${todayStr}T23:59:59.999Z`,
    };
  }

  if (period === 'weekly') {
    const start = new Date(Date.UTC(y, m, day - 6));
    const startStr = toIsoDate(start);
    return {
      period,
      label: `Last 7 Days (${startStr} to ${todayStr})`,
      startDate: startStr,
      endDate: todayStr,
      startIso: `${startStr}T00:00:00.000Z`,
      endIso: `${todayStr}T23:59:59.999Z`,
    };
  }

  if (period === 'monthly') {
    const start = new Date(Date.UTC(y, m, 1));
    const end = new Date(Date.UTC(y, m + 1, 0));
    const startStr = toIsoDate(start);
    const endStr = toIsoDate(end);
    return {
      period,
      label: start.toLocaleString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      startDate: startStr,
      endDate: endStr,
      startIso: `${startStr}T00:00:00.000Z`,
      endIso: `${endStr}T23:59:59.999Z`,
    };
  }

  if (period === 'annual') {
    const startStr = `${y}-01-01`;
    const endStr = `${y}-12-31`;
    return {
      period,
      label: `${y} Annual`,
      startDate: startStr,
      endDate: endStr,
      startIso: `${startStr}T00:00:00.000Z`,
      endIso: `${endStr}T23:59:59.999Z`,
    };
  }

  if (period === 'custom' && customStart && customEnd && DATE_RE.test(customStart) && DATE_RE.test(customEnd)) {
    const [s, e] = customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart];
    return {
      period,
      label: `${s} to ${e}`,
      startDate: s,
      endDate: e,
      startIso: `${s}T00:00:00.000Z`,
      endIso: `${e}T23:59:59.999Z`,
    };
  }

  return {
    period: 'all_time',
    label: 'All Time',
    startDate: '2000-01-01',
    endDate: todayStr,
    startIso: '2000-01-01T00:00:00.000Z',
    endIso: `${todayStr}T23:59:59.999Z`,
  };
}

export const financeSettingsSchema = z.object({
  electricityRateCentsPerKwh: z.number().int().min(0).max(500).default(15),
  labourHourlyRateCents: z.number().int().min(0).max(50000).default(3000),
  failedPrintContingencyPercent: z.number().min(0).max(100).default(15),
  defaultFilamentReplacementCentsPerKg: z.number().int().min(0).max(50000).default(2599),
  pstSmallSellerWarningCents: z.number().int().min(0).max(100000000).default(800000),
  pstSmallSellerThresholdCents: z.number().int().min(100).max(100000000).default(1000000),
  gstSmallSupplierWarningCents: z.number().int().min(0).max(100000000).default(2500000),
  gstSmallSupplierThresholdCents: z.number().int().min(100).max(100000000).default(3000000),
});

export const expenseCreateSchema = z.object({
  expenseDate: z.string().regex(DATE_RE, 'Use YYYY-MM-DD date format.'),
  category: z.enum(EXPENSE_CATEGORIES),
  vendor: z.string().trim().max(160).optional().default(''),
  description: z.string().trim().min(1).max(300),
  amountCents: z.number().int().min(0).max(100_000_000),
  taxCents: z.number().int().min(0).max(50_000_000).optional().default(0),
  paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS).optional().default('card'),
  printerId: z.number().int().positive().nullable().optional(),
  quoteId: z.number().int().positive().nullable().optional(),
  spoolId: z.number().int().positive().nullable().optional(),
  receiptReference: z.string().trim().max(160).optional().default(''),
  isDeductible: z.boolean().optional().default(true),
  notes: z.string().trim().max(1000).optional().default(''),
});

export const expenseUpdateSchema = expenseCreateSchema.partial();

export const maintenanceLogCreateSchema = z.object({
  printerId: z.number().int().positive(),
  performedAt: z.string().regex(DATE_RE, 'Use YYYY-MM-DD date format.'),
  componentType: z.enum(MAINTENANCE_COMPONENT_TYPES),
  title: z.string().trim().min(1).max(200),
  costCents: z.number().int().min(0).max(50_000_000).optional().default(0),
  printerHoursAtService: z.number().min(0).max(1_000_000).nullable().optional(),
  recordExpense: z.boolean().optional().default(true),
  vendor: z.string().trim().max(160).optional().default(''),
  paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS).optional().default('card'),
  receiptReference: z.string().trim().max(160).optional().default(''),
  notes: z.string().trim().max(1000).optional().default(''),
});

export const labourLogCreateSchema = z.object({
  quoteId: z.number().int().positive().nullable().optional(),
  printerId: z.number().int().positive().nullable().optional(),
  workDate: z.string().regex(DATE_RE, 'Use YYYY-MM-DD date format.'),
  taskType: z.enum(LABOUR_TASK_TYPES),
  minutes: z.number().min(1).max(10080),
  hourlyRateCents: z.number().int().min(0).max(50000).optional(),
  isPersonal: z.boolean().optional().default(false),
  notes: z.string().trim().max(1000).optional().default(''),
});
