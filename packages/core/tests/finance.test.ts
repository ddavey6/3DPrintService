import { describe, expect, it } from 'vitest';
import { DEFAULT_BUSINESS_SETTINGS, DEFAULT_FINANCE_SETTINGS, toPublicBusinessSettings } from '../src/defaults.ts';
import {
  calculateDepreciationPerHourCents,
  calculateElectricityCostCents,
  calculateEstimatedJobProfitability,
  calculateFilamentCostCents,
  calculateLabourCostCents,
  calculateRealizedPeriodProfitability,
  evaluateTaxThresholds,
  resolveReportDateRange,
} from '../src/finance.ts';

describe('Stage 6 core financial engine', () => {
  it('calculates printer depreciation per hour safely including X2D defaults and edge cases', () => {
    expect(calculateDepreciationPerHourCents(135000, 20000, 3000)).toBe(38);
    expect(calculateDepreciationPerHourCents(35000, 5000, 2500)).toBe(12);
    expect(calculateDepreciationPerHourCents(50000, 50000, 1000)).toBe(0);
    expect(calculateDepreciationPerHourCents(50000, 60000, 1000)).toBe(0);
    expect(calculateDepreciationPerHourCents(100000, 10000, 0)).toBe(0);
  });

  it('calculates electricity, filament (actual vs retail), and labour costs in integer cents', () => {
    // 220W for 10h @ 15c/kWh => 2.2 kWh * 15 = 33c
    expect(calculateElectricityCostCents(220, 600, 15)).toBe(33);
    expect(calculateElectricityCostCents(0, 600, 15)).toBe(0);

    // 100g of $18.00 sale spool vs $26.00 retail spool
    expect(calculateFilamentCostCents(100, 1800, 1000)).toBe(180);
    expect(calculateFilamentCostCents(100, 2600, 1000)).toBe(260);
    expect(calculateFilamentCostCents(-10, 2600, 1000)).toBe(0);

    // 30 minutes at $30/hr => $15.00
    expect(calculateLabourCostCents(30, 3000)).toBe(1500);
    expect(calculateLabourCostCents(15, 3000)).toBe(750);
  });

  it('computes estimated job profitability with 15% failed-print contingency', () => {
    const res = calculateEstimatedJobProfitability({
      revenueCents: 4000,
      filamentActualCostCents: 180,
      filamentRetailCostCents: 260,
      printMinutes: 240, // 4h
      wattsEstimate: 220,
      electricityRateCentsPerKwh: 15, // 13c
      depreciationPerHourCents: 38, // 152c
      failedPrintContingencyPercent: 15, // round((260+13)*0.15) = 41c
      labourMinutes: 30,
      labourHourlyRateCents: 3000, // 1500c
    });
    expect(res.electricityCostCents).toBe(13);
    expect(res.depreciationCostCents).toBe(152);
    expect(res.failedPrintContingencyCents).toBe(41);
    expect(res.labourCostCents).toBe(1500);
    expect(res.estimatedCashCostCents).toBe(193);
    expect(res.estimatedCashProfitCents).toBe(3807);
    expect(res.estimatedTotalEconomicCostCents).toBe(260 + 13 + 152 + 41 + 1500);
    expect(res.estimatedEconomicProfitCents).toBe(4000 - (260 + 13 + 152 + 41 + 1500));
    expect(res.profitPerMachineHourCents).toBe(Math.round(res.estimatedEconomicProfitCents / 4));
    expect(res.profitPerLabourHourCents).toBe(Math.round(res.estimatedEconomicProfitCents / 0.5));
  });

  it('computes realized period profitability WITHOUT double-counting failed-print contingency', () => {
    const res = calculateRealizedPeriodProfitability({
      completedOrderRevenueCents: 20000,
      netCashCollectedCents: 22000, // includes deposit on an in-progress order
      actualPurchaseMaterialCostCents: 1800,
      retailReplacementMaterialCostCents: 2600,
      actualFailedPrintCostCents: 520,
      electricityCostCents: 150,
      depreciationCostCents: 380,
      maintenanceExpensesCents: 2000,
      filamentPurchaseCashCents: 2599,
      equipmentExpensesCents: 0,
      paymentFeesCents: 0,
      otherOperatingExpensesCents: 500,
      totalRecordedExpensesCents: 5099,
      labourMinutes: 120,
      labourCostCents: 6000,
      businessMachineHours: 10,
    });
    expect(res.contingencyCents).toBe(0);
    expect(res.actualCashProfitCents).toBe(22000 - 5099);
    // Operating profit uses retail replacement + actual failure waste + electricity + maintenance + fees + other (NO contingency!)
    expect(res.operatingProfitBeforeLabourCents).toBe(20000 - 2600 - 520 - 150 - 2000 - 0 - 500);
    expect(res.economicProfitCents).toBe(res.operatingProfitBeforeLabourCents - 380 - 6000);
    expect(res.profitPerMachineHourCents).toBe(Math.round(res.economicProfitCents / 10));
    expect(res.profitPerLabourHourCents).toBe(Math.round(res.economicProfitCents / 2));
  });

  it('evaluates BC PST ($8k/$10k) and CRA GST ($25k/$30k) thresholds with disclaimer', () => {
    const low = evaluateTaxThresholds(200000, DEFAULT_FINANCE_SETTINGS);
    expect(low.bcPst.status).toBe('ok');
    expect(low.craGst.status).toBe('ok');

    const pstWarn = evaluateTaxThresholds(850000, DEFAULT_FINANCE_SETTINGS);
    expect(pstWarn.bcPst.status).toBe('warning');
    expect(pstWarn.craGst.status).toBe('ok');

    const pstOverGstWarn = evaluateTaxThresholds(2600000, DEFAULT_FINANCE_SETTINGS);
    expect(pstOverGstWarn.bcPst.status).toBe('exceeded');
    expect(pstOverGstWarn.craGst.status).toBe('warning');

    const bothOver = evaluateTaxThresholds(3100000, DEFAULT_FINANCE_SETTINGS);
    expect(bothOver.bcPst.status).toBe('exceeded');
    expect(bothOver.craGst.status).toBe('exceeded');
    expect(bothOver.disclaimer.toLowerCase()).toContain('accountant');
  });

  it('resolves daily, weekly, monthly, annual, custom, and all_time date ranges cleanly', () => {
    const ref = '2026-12-28T05:00:00.000Z';
    expect(resolveReportDateRange('daily', undefined, undefined, ref).startDate).toBe('2026-12-28');
    expect(resolveReportDateRange('weekly', undefined, undefined, ref).startDate).toBe('2026-12-22');
    const monthly = resolveReportDateRange('monthly', undefined, undefined, ref);
    expect(monthly.startDate).toBe('2026-12-01');
    expect(monthly.endDate).toBe('2026-12-31');
    const annual = resolveReportDateRange('annual', undefined, undefined, ref);
    expect(annual.startDate).toBe('2026-01-01');
    expect(annual.endDate).toBe('2026-12-31');
    const custom = resolveReportDateRange('custom', '2026-06-15', '2026-06-01', ref);
    expect(custom.startDate).toBe('2026-06-01');
    expect(custom.endDate).toBe('2026-06-15');
    expect(resolveReportDateRange('all_time', undefined, undefined, ref).startDate).toBe('2000-01-01');
  });

  it('keeps finance settings strictly scrubbed from public business settings', () => {
    const pub = toPublicBusinessSettings(DEFAULT_BUSINESS_SETTINGS);
    expect('finance' in pub).toBe(false);
    expect(JSON.stringify(pub)).not.toContain('electricityRateCentsPerKwh');
    expect(JSON.stringify(pub)).not.toContain('labourHourlyRateCents');
  });
});
