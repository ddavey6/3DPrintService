import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRICING_RULES,
  calculateQuote,
  formatCad,
  validateExternalModelUrl,
} from '../src/index.ts';

describe('calculateQuote — specification worked examples & material rates', () => {
  it('contains all 12 default material selling rates from the specification', () => {
    expect(DEFAULT_PRICING_RULES.materials).toHaveLength(12);
    const byCode = Object.fromEntries(
      DEFAULT_PRICING_RULES.materials.map((m) => [m.code, m.ratePer100gCents]),
    );
    expect(byCode).toEqual({
      PLA_BASIC: 1200,
      PLA_MATTE: 1200,
      PLA_SILK: 1500,
      PETG_BASIC_HF: 1200,
      PETG_TRANSLUCENT: 1500,
      ABS: 1400,
      ASA: 1600,
      PLA_CF: 2000,
      PETG_CF: 2200,
      TPU: 2500,
      PC: 2500,
      PA_CF: 4500,
    });
  });

  it('matches spec example 1: 100g PLA Basic + 4 hours = $20.00 CAD', () => {
    const result = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(result.materialTotalCents).toBe(1200);
    expect(result.machineTotalCents).toBe(800);
    expect(result.minimumOrderAdjustmentCents).toBe(0);
    expect(result.grandTotalCents).toBe(2000);
    expect(result.depositCents).toBe(500);
    expect(result.balanceAtPickupCents).toBe(1500);
    expect(result.isBindingQuote).toBe(false);
    expect(formatCad(result.grandTotalCents)).toBe('$20.00');
  });

  it('matches spec example 2: 500g PLA Basic + 15 hours = $90.00 CAD', () => {
    const result = calculateQuote(
      {
        plates: [{ printTimeMinutes: 900, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 500 }] }],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(result.materialTotalCents).toBe(6000);
    expect(result.machineTotalCents).toBe(3000);
    expect(result.grandTotalCents).toBe(9000);
    expect(result.depositCents).toBe(2250);
    expect(result.balanceAtPickupCents).toBe(6750);
  });

  it('applies minimum order floor of $15.00 CAD for small prints', () => {
    const result = calculateQuote(
      {
        plates: [{ printTimeMinutes: 30, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 20 }] }],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(result.materialTotalCents).toBe(240);
    expect(result.machineTotalCents).toBe(100);
    expect(result.printSubtotalBeforeMinCents).toBe(340);
    expect(result.minimumOrderAdjustmentCents).toBe(1160);
    expect(result.grandTotalCents).toBe(1500);
    expect(result.depositCents).toBe(500);
    expect(result.warnings.some((w) => w.code === 'MINIMUM_ORDER_APPLIED')).toBe(true);
  });
});

describe('calculateQuote — multi-material, multi-plate & double-count guards', () => {
  it('prices multicolour and multimaterial filaments at each material rate', () => {
    const result = calculateQuote(
      {
        plates: [
          {
            printTimeMinutes: 180,
            filaments: [
              { materialCode: 'PLA_BASIC', colourName: 'Black', totalGrams: 100 },
              { materialCode: 'PETG_TRANSLUCENT', colourName: 'Clear', totalGrams: 50 },
              { materialCode: 'PA_CF', colourName: 'Carbon', totalGrams: 20 },
            ],
          },
        ],
      },
      DEFAULT_PRICING_RULES,
    );
    // 1200 + 750 + 900 = 2850 material, 600 machine = 3450
    expect(result.materialTotalCents).toBe(2850);
    expect(result.machineTotalCents).toBe(600);
    expect(result.grandTotalCents).toBe(3450);
  });

  it('sums filament breakdown components when totalGrams is omitted', () => {
    const result = calculateQuote(
      {
        plates: [
          {
            printTimeMinutes: 120,
            filaments: [
              {
                materialCode: 'PLA_BASIC',
                breakdown: {
                  modelGrams: 60,
                  supportGrams: 15,
                  supportInterfaceGrams: 5,
                  flushedGrams: 10,
                  primeTowerGrams: 7,
                  brimGrams: 2,
                  otherGrams: 1,
                },
              },
            ],
          },
        ],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(result.totalFilamentGrams).toBe(100);
    expect(result.materialTotalCents).toBe(1200);
    expect(result.warnings).toHaveLength(0);
  });

  it('does not double-count when both totalGrams and breakdown are supplied, and flags mismatches', () => {
    const result = calculateQuote(
      {
        plates: [
          {
            printTimeMinutes: 120,
            filaments: [
              {
                materialCode: 'PLA_BASIC',
                totalGrams: 100,
                breakdown: { modelGrams: 80, supportGrams: 5, flushedGrams: 5 },
              },
            ],
          },
        ],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(result.totalFilamentGrams).toBe(100);
    expect(result.materialTotalCents).toBe(1200);
    expect(result.warnings.some((w) => w.code === 'COMPONENT_SUM_MISMATCH')).toBe(true);
  });

  it('handles multiple plates and copies without double-multiplying already-sliced plates', () => {
    const notMultiplied = calculateQuote(
      {
        plates: [
          { name: 'Body', copies: 3, printTimeMinutes: 60, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 50 }] },
          { name: 'Lid', copies: 1, printTimeMinutes: 30, filaments: [{ materialCode: 'PLA_MATTE', totalGrams: 25 }] },
        ],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(notMultiplied.totalFilamentGrams).toBe(175);
    expect(notMultiplied.totalPrintMinutes).toBe(210);

    const alreadyMultiplied = calculateQuote(
      {
        plates: [
          {
            name: 'Sliced Multi-Copy Plate',
            copies: 4,
            quantitiesAlreadyMultiplied: true,
            printTimeMinutes: 240,
            filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 200 }],
          },
        ],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(alreadyMultiplied.totalFilamentGrams).toBe(200);
    expect(alreadyMultiplied.totalPrintMinutes).toBe(240);
  });

  it('calculates 15% inventory planning reserve without charging the customer', () => {
    const result = calculateQuote(
      {
        plates: [{ printTimeMinutes: 120, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 200 }] }],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(result.materialTotalCents).toBe(2400);
    expect(result.inventoryReserveByMaterial).toEqual([
      {
        materialCode: 'PLA_BASIC',
        materialName: 'PLA Basic',
        estimatedGrams: 200,
        reserveGrams: 30,
        totalRequiredGrams: 230,
      },
    ]);
  });

  it('supports optional per-material machine hour rate overrides', () => {
    const customRules = {
      ...DEFAULT_PRICING_RULES,
      materials: DEFAULT_PRICING_RULES.materials.map((m) =>
        m.code === 'PA_CF' ? { ...m, machineHourRateOverrideCents: 300 } : m,
      ),
    };
    const result = calculateQuote(
      {
        plates: [{ printTimeMinutes: 120, filaments: [{ materialCode: 'PA_CF', totalGrams: 50 }] }],
      },
      customRules,
    );
    expect(result.machineTotalCents).toBe(600);
    expect(result.materialTotalCents).toBe(2250);
  });
});

describe('calculateQuote — special order, services, rush, discounts, BC tax & deposits', () => {
  it('preserves automatic unused-stock earnings without counting handling as spool cost', () => {
    for (const cost of [1999, 2199, 2299, 3199, 4499, 16599]) {
      for (const grams of [1, 100, 334.16, 999, 1000]) {
        const result = calculateQuote({
          plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: grams }] }],
          specialOrders: [{ stockKey: 'pid:1', mode: 'unused_spool_formula', spoolWeightGrams: 1000,
            spoolsRequired: 1, spoolRetailCostCents: cost, consumedGrams: grams,
            supplierShippingCents: 250, supplierTaxCents: 100 }],
        }, DEFAULT_PRICING_RULES);
        const line = result.specialOrderLines[0]!;
        const basis = Math.max(2499, cost);
        expect(line.surchargeCents).toBe(basis - Math.round(basis * (grams / 1000)) + 350);
        expect(line.procurementCostCents).toBe(cost + 350);
        expect(line.handlingCents).toBe(line.surchargeCents - line.unusedPortionCents - 350);
      }
    }
  });

  it('matches spec special-order example: $20 print + $22.99 spool (100g used) = $40.69 total', () => {
    const result = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        specialOrders: [
          {
            label: 'Bambu PLA Basic Jade Green',
            mode: 'unused_spool_formula',
            spoolWeightGrams: 1000,
            spoolRetailCostCents: 2299,
            consumedGrams: 100,
            spoolsRequired: 1,
            supplierShippingCents: 0,
            supplierTaxCents: 0,
          },
        ],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(result.specialOrderLines[0]?.consumedReplacementCents).toBe(230);
    expect(result.specialOrderLines[0]?.unusedPortionCents).toBe(2069);
    expect(result.specialOrderSurchargeCents).toBe(2069);
    expect(result.grandTotalCents).toBe(4069);
    expect(result.depositCents).toBe(2299); // procurement cost > 50% of 4069 (2035)
    expect(result.turnaroundMinDays).toBe(7);
    expect(result.turnaroundMaxDays).toBe(14);
  });

  it('supports flat_fee, reduced_custom, and waived special-order modes and flags procurement > total', () => {
    const waived = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        specialOrders: [
          {
            mode: 'waived',
            spoolWeightGrams: 1000,
            spoolRetailCostCents: 3500,
            consumedGrams: 100,
            spoolsRequired: 1,
            supplierShippingCents: 0,
            supplierTaxCents: 0,
          },
        ],
      },
      DEFAULT_PRICING_RULES,
    );
    expect(waived.specialOrderSurchargeCents).toBe(0);
    expect(waived.grandTotalCents).toBe(2000);
    expect(waived.warnings.some((w) => w.code === 'PROCUREMENT_EXCEEDS_TOTAL')).toBe(true);
    expect(waived.depositCents).toBe(2000); // capped at grand total!
    expect(waived.balanceAtPickupCents).toBe(0);
  });

  it('applies rush surcharge (50%), CAD (50% deposit), finishing, and discounts accurately', () => {
    const result = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        finishingHours: 1,
        cadDesignHours: 1,
        isRush: true,
        discountPercent: 10,
      },
      DEFAULT_PRICING_RULES,
    );
    // Print = 2000, finishing = 3000, rush = 50% of (2000 + 3000) = 2500, CAD = 5000
    // Subtotal = 12500, 10% discount = 1250, total = 11250
    expect(result.rushSurchargeCents).toBe(2500);
    expect(result.cadDesignCents).toBe(5000);
    expect(result.subtotalBeforeDiscountCents).toBe(12500);
    expect(result.discountCents).toBe(1250);
    expect(result.grandTotalCents).toBe(11250);
    expect(result.depositCents).toBe(11250); // rush = 100%
  });

  it('calculates BC PST (7%) and GST (5%) independently (non-compounded) only when enabled', () => {
    const withTax = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
      },
      { ...DEFAULT_PRICING_RULES, gstEnabled: true, pstEnabled: true },
    );
    expect(withTax.gstCents).toBe(100); // 5% of $20.00
    expect(withTax.pstCents).toBe(140); // 7% of $20.00 (NOT 7% of $21.00)
    expect(withTax.grandTotalCents).toBe(2240);
  });

  it('marks reviewed quotes and confirmed orders as binding, instant estimates as non-binding', () => {
    const reviewed = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        classification: 'reviewed_quote',
      },
      DEFAULT_PRICING_RULES,
    );
    expect(reviewed.isBindingQuote).toBe(true);
  });

  it('applies positive and negative manual price adjustments with reason and floors safely at $0', () => {
    const plus = calculateQuote(
      {
        plates: [
          {
            copies: 2,
            printTimeMinutes: 120,
            filaments: [
              {
                materialCode: 'PLA_BASIC',
                totalGrams: 50,
                breakdown: { modelGrams: 35, supportGrams: 10, flushedGrams: 5 },
              },
            ],
          },
        ],
        manualAdjustmentCents: 800,
        manualAdjustmentReason: 'Extra support cleanup',
      },
      DEFAULT_PRICING_RULES,
    );
    // 2 copies * 50g = 100g ($12.00) + 2 copies * 2h = 4h ($8.00) = $20.00 + $8.00 = $28.00
    expect(plus.manualAdjustmentCents).toBe(800);
    expect(plus.manualAdjustmentReason).toBe('Extra support cleanup');
    expect(plus.grandTotalCents).toBe(2800);
    expect(plus.depositCents).toBe(700); // 25% of $28.00
    expect(plus.filamentLines[0]?.breakdown).toEqual({
      modelGrams: 70,
      supportGrams: 20,
      flushedGrams: 10,
    });

    const minus = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        manualAdjustmentCents: -500,
        manualAdjustmentReason: 'Courtesy adjustment',
      },
      DEFAULT_PRICING_RULES,
    );
    expect(minus.manualAdjustmentCents).toBe(-500);
    expect(minus.grandTotalCents).toBe(1500);

    const floored = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        manualAdjustmentCents: -99999,
      },
      DEFAULT_PRICING_RULES,
    );
    expect(floored.grandTotalCents).toBe(0);
    expect(floored.depositCents).toBe(0);
  });

  it('applies percentage, fixed-dollar, and Friends & Family near-cost promo rules accurately', () => {
    // 100g PLA Basic ($12) + 4h machine ($8) = $20.00 standard
    const pctPromo = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        promoRule: { code: 'LOCAL20', discountType: 'percent', discountPercent: 20 },
      },
      DEFAULT_PRICING_RULES,
    );
    expect(pctPromo.promoCode).toBe('LOCAL20');
    expect(pctPromo.promoDiscountCents).toBe(400);
    expect(pctPromo.discountCents).toBe(400);
    expect(pctPromo.grandTotalCents).toBe(1600);

    const fixedPromo = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        promoRule: { code: 'FIVEOFF', discountType: 'fixed_cents', discountFixedCents: 500 },
      },
      DEFAULT_PRICING_RULES,
    );
    expect(fixedPromo.promoCode).toBe('FIVEOFF');
    expect(fixedPromo.discountCents).toBe(500);
    expect(fixedPromo.grandTotalCents).toBe(1500);

    // Friends & Family: 25% of $12/100g PLA = $3.00/100g, $0/hr machine, waive $15 min
    const friendsPla = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        promoRule: {
          code: 'FRIENDS',
          discountType: 'friends_cost',
          friendsMaterialPercent: 25,
          friendsMachineHourCents: 0,
          friendsWaiveMinimum: true,
        },
      },
      DEFAULT_PRICING_RULES,
    );
    expect(friendsPla.promoCode).toBe('FRIENDS');
    expect(friendsPla.promoDiscountCents).toBe(1700);
    expect(friendsPla.grandTotalCents).toBe(300); // Exactly $3.00 for 100g PLA
    expect(friendsPla.depositCents).toBe(300); // Deposit capped at grand total

    // Friends & Family scales safely for PA-CF ($45/100g * 25% = $11.25/100g)
    const friendsPacf = calculateQuote(
      {
        plates: [{ printTimeMinutes: 120, filaments: [{ materialCode: 'PA_CF', totalGrams: 100 }] }],
        promoRule: {
          code: 'FRIENDS',
          discountType: 'friends_cost',
          friendsMaterialPercent: 25,
          friendsMachineHourCents: 0,
          friendsWaiveMinimum: true,
        },
      },
      DEFAULT_PRICING_RULES,
    );
    expect(friendsPacf.grandTotalCents).toBe(1125); // $11.25

    // Combining promo + custom admin $1 off
    const combined = calculateQuote(
      {
        plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
        promoRule: { code: 'LOCAL20', discountType: 'percent', discountPercent: 20 },
        discountFixedCents: 100,
      },
      DEFAULT_PRICING_RULES,
    );
    expect(combined.promoDiscountCents).toBe(400);
    expect(combined.discountCents).toBe(500);
    expect(combined.grandTotalCents).toBe(1500);
  });
});

describe('validateExternalModelUrl', () => {
  it('accepts MakerWorld, Printables, and Thingiverse HTTPS links', () => {
    const mw = validateExternalModelUrl('https://makerworld.com/en/models/123456-phone-stand');
    expect(mw.valid).toBe(true);
    expect(mw.repository).toBe('MakerWorld');

    const pr = validateExternalModelUrl('https://www.printables.com/model/999-hook');
    expect(pr.valid).toBe(true);
    expect(pr.repository).toBe('Printables');

    const th = validateExternalModelUrl('https://www.thingiverse.com/thing:12345');
    expect(th.valid).toBe(true);
    expect(th.repository).toBe('Thingiverse');
  });

  it('rejects javascript:, http:, localhost, private IPs, credentials, and non-443 ports', () => {
    expect(validateExternalModelUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateExternalModelUrl('data:text/html,<script>alert(1)</script>').valid).toBe(false);
    expect(validateExternalModelUrl('http://makerworld.com/model/1').valid).toBe(false);
    expect(validateExternalModelUrl('https://localhost/model').valid).toBe(false);
    expect(validateExternalModelUrl('https://127.0.0.1/model').valid).toBe(false);
    expect(validateExternalModelUrl('https://192.168.1.10/model').valid).toBe(false);
    expect(validateExternalModelUrl('https://169.254.169.254/latest/meta-data').valid).toBe(false);
    expect(validateExternalModelUrl('https://[::1]/secret').valid).toBe(false);
    expect(validateExternalModelUrl('https://user:pass@makerworld.com/m').valid).toBe(false);
    expect(validateExternalModelUrl('https://makerworld.com:8443/m').valid).toBe(false);
  });
});
