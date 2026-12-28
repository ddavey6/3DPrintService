import { describe, expect, it } from 'vitest';
import {
  MEASUREMENT_RELIABILITY,
  calculateRemainingFromPercent,
  calculateRemainingFromScale,
  calculateRequiredGramsWithReserve,
  classifyProductAvailability,
  planSpoolAllocation,
  shouldAcceptMeasurement,
} from '../src/index.ts';

describe('Inventory weight & reserve helpers', () => {
  it('calculates remaining filament from kitchen scale gross minus tare', () => {
    expect(calculateRemainingFromScale(1000, 250)).toBe(750);
    expect(calculateRemainingFromScale(240, 250)).toBe(0);
    expect(calculateRemainingFromScale(573.45, 250)).toBe(323.5);
  });

  it('calculates remaining filament from clamped percentage estimate', () => {
    expect(calculateRemainingFromPercent(1000, 75)).toBe(750);
    expect(calculateRemainingFromPercent(1000, 120)).toBe(1000);
    expect(calculateRemainingFromPercent(500, -10)).toBe(0);
  });

  it('calculates reserve allowance and flags reprint risk below 100%', () => {
    const std = calculateRequiredGramsWithReserve(200, 15);
    expect(std.requiredGrams).toBe(230);
    expect(std.reserveGrams).toBe(30);
    expect(std.reprintWarning).toBe(true);

    const high = calculateRequiredGramsWithReserve(200, 100);
    expect(high.requiredGrams).toBe(400);
    expect(high.reprintWarning).toBe(false);
  });
});

describe('classifyProductAvailability', () => {
  it('classifies in_stock, limited_stock, insufficient_stock, special_order, and unavailable accurately', () => {
    expect(
      classifyProductAvailability({ isActive: false, specialOrderable: true, physicalGrams: 500, reservedGrams: 0 }).status,
    ).toBe('unavailable');

    expect(
      classifyProductAvailability({ isActive: true, specialOrderable: true, physicalGrams: 750, reservedGrams: 200 }).status,
    ).toBe('in_stock');

    expect(
      classifyProductAvailability({ isActive: true, specialOrderable: true, physicalGrams: 220, reservedGrams: 50 }).status,
    ).toBe('limited_stock');

    expect(
      classifyProductAvailability({
        isActive: true,
        specialOrderable: true,
        physicalGrams: 300,
        reservedGrams: 100,
        requiredGrams: 250,
      }),
    ).toMatchObject({ status: 'insufficient_stock', availableGrams: 200, shortfallGrams: 50 });

    expect(
      classifyProductAvailability({ isActive: true, specialOrderable: true, physicalGrams: 0, reservedGrams: 0 }).status,
    ).toBe('special_order');

    expect(
      classifyProductAvailability({ isActive: true, specialOrderable: false, physicalGrams: 100, reservedGrams: 150 }),
    ).toMatchObject({ status: 'unavailable', availableGrams: 0, overReservedGrams: 50 });
  });
});

describe('planSpoolAllocation', () => {
  const sampleSpools = [
    { id: 1, spoolCode: 'SP-0001', location: 'storage_shelf' as const, status: 'active' as const, remainingG: 800, reservedG: 0, amsSlot: null },
    { id: 2, spoolCode: 'SP-0002', location: 'x2d_ams' as const, status: 'active' as const, remainingG: 400, reservedG: 100, amsSlot: 1 },
    { id: 3, spoolCode: 'SP-0003', location: 'storage_shelf' as const, status: 'active' as const, remainingG: 200, reservedG: 0, amsSlot: null },
  ];

  it('prefers an already-loaded AMS spool when it can fulfill single-spool', () => {
    const plan = planSpoolAllocation({
      spools: sampleSpools,
      nominalWeightG: 1000,
      estimatedGrams: 200,
      reservePercent: 15, // 230g
      allowMultiSpoolSwap: false,
    });
    expect(plan.canFulfill).toBe(true);
    expect(plan.requiresSpoolChange).toBe(false);
    expect(plan.allocations).toHaveLength(1);
    expect(plan.allocations[0]?.spoolCode).toBe('SP-0002');
    expect(plan.allocations[0]?.allocateGrams).toBe(230);
  });

  it('supports multi-spool split when single spool is insufficient and flags spool change', () => {
    const plan = planSpoolAllocation({
      spools: sampleSpools,
      nominalWeightG: 1000,
      estimatedGrams: 800,
      reservePercent: 15, // 920g
      allowMultiSpoolSwap: true,
    });
    expect(plan.canFulfill).toBe(true);
    expect(plan.requiresSpoolChange).toBe(true);
    expect(plan.needsSpecialOrder).toBe(false);
    expect(plan.allocatedGrams).toBe(920);
    expect(plan.allocations).toHaveLength(2);
    expect(plan.allocations[0]?.spoolCode).toBe('SP-0002'); // 300g available
    expect(plan.allocations[1]?.spoolCode).toBe('SP-0001'); // 620g from 800g
  });

  it('reports special-order shortfall when total available is insufficient', () => {
    const plan = planSpoolAllocation({
      spools: sampleSpools,
      nominalWeightG: 1000,
      estimatedGrams: 1500,
      reservePercent: 15, // 1725g
      allowMultiSpoolSwap: true,
    });
    expect(plan.canFulfill).toBe(false);
    expect(plan.needsSpecialOrder).toBe(true);
    expect(plan.shortfallGrams).toBe(425); // 1725 - (300 + 800 + 200)
    expect(plan.recommendedSpoolsToOrder).toBe(1);
  });
});

describe('shouldAcceptMeasurement reliability guard', () => {
  it('blocks lower-reliability AMS sync from overwriting a newer scale measurement', () => {
    const res = shouldAcceptMeasurement({
      existingSource: 'scale',
      existingReliability: MEASUREMENT_RELIABILITY.scale,
      existingMeasuredAt: '2026-12-27T10:00:00Z',
      incomingSource: 'ams_sync',
      incomingReliability: MEASUREMENT_RELIABILITY.ams_sync,
      incomingMeasuredAt: '2026-12-27T12:00:00Z',
    });
    expect(res.accept).toBe(false);
  });

  it('blocks stale AMS sync older than existing reading', () => {
    const res = shouldAcceptMeasurement({
      existingSource: 'ams_sync',
      existingReliability: MEASUREMENT_RELIABILITY.ams_sync,
      existingMeasuredAt: '2026-12-27T12:00:00Z',
      incomingSource: 'ams_sync',
      incomingReliability: MEASUREMENT_RELIABILITY.ams_sync,
      incomingMeasuredAt: '2026-12-27T11:00:00Z',
    });
    expect(res.accept).toBe(false);
  });

  it('always allows manual owner corrections', () => {
    const res = shouldAcceptMeasurement({
      existingSource: 'scale',
      existingReliability: MEASUREMENT_RELIABILITY.scale,
      existingMeasuredAt: '2026-12-27T12:00:00Z',
      incomingSource: 'manual_grams',
      incomingReliability: MEASUREMENT_RELIABILITY.manual_grams,
      incomingMeasuredAt: '2026-12-27T12:05:00Z',
    });
    expect(res.accept).toBe(true);
  });
});
