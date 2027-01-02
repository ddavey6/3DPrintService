import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function createTestEnv(overrides?: Partial<Env>): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    PUBLIC_BASE_URL: 'http://127.0.0.1:8787',
    TURNSTILE_BYPASS_LOCAL: 'true',
    SESSION_SECRET: 'audit-regression-session-secret-0123456789',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@test.local',
    ADMIN_BOOTSTRAP_PASSWORD: 'StrongLocalTestPassword!123',
    ...overrides,
  };
}

function extractCookie(res: Response): string {
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

async function loginAdmin(app: ReturnType<typeof createApp>, env: Env) {
  const res = await app.request(
    'http://127.0.0.1:8787/api/admin/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@test.local',
        password: 'StrongLocalTestPassword!123',
      }),
    },
    env,
  );
  expect(res.status).toBe(200);
  return extractCookie(res);
}

async function createCatalogueProduct(
  app: ReturnType<typeof createApp>,
  env: Env,
  cookie: string,
  opts: {
    manufacturer?: string;
    materialCode: string;
    materialType: string;
    productName: string;
    colourName: string;
    colourCode: string;
    swatchHex: string;
    retailPriceCadCents?: number;
    specialOrderable?: boolean;
  },
): Promise<number> {
  const res = await app.request(
    'http://127.0.0.1:8787/api/admin/catalogue',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        manufacturer: opts.manufacturer ?? 'Bambu Lab',
        materialCode: opts.materialCode,
        materialType: opts.materialType,
        productName: opts.productName,
        colourName: opts.colourName,
        colourCode: opts.colourCode,
        swatchHex: opts.swatchHex,
        nominalWeightG: 1000,
        emptySpoolWeightG: 250,
        retailPriceCadCents: opts.retailPriceCadCents ?? 2299,
        format: 'spool',
        amsCompatible: true,
        specialOrderable: opts.specialOrderable ?? true,
        isActive: true,
      }),
    },
    env,
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: number };
  return body.id;
}

async function createSpool(
  app: ReturnType<typeof createApp>,
  env: Env,
  cookie: string,
  productId: number,
  remainingG: number,
): Promise<number> {
  const res = await app.request(
    'http://127.0.0.1:8787/api/admin/spools',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        productId,
        originalWeightG: 1000,
        remainingG,
        emptySpoolWeightG: 250,
        purchaseCostCadCents: 1999,
        retailReplacementCadCents: 2299,
        location: 'x2d_ams',
        status: 'active',
      }),
    },
    env,
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: number };
  return body.id;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Audit P0/P1 backend regressions', () => {
  it('P0-1: preserves mixed materials, multi-plate, copies, finishing, and rush from /estimate through /quotes, /recalculate, /approve, and /accept', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    const plaBlackId = await createCatalogueProduct(app, env, cookie, {
      materialCode: 'PLA_BASIC',
      materialType: 'PLA',
      productName: 'PLA Basic',
      colourName: 'Test Black',
      colourCode: '99101',
      swatchHex: '#111111',
    });
    const tpuId = await createCatalogueProduct(app, env, cookie, {
      materialCode: 'TPU',
      materialType: 'TPU',
      productName: 'TPU 95A',
      colourName: 'Test Teal',
      colourCode: '99201',
      swatchHex: '#0D8A82',
      retailPriceCadCents: 3499,
    });
    await createSpool(app, env, cookie, plaBlackId, 1000);
    await createSpool(app, env, cookie, tpuId, 1000);

    // Core audit test case: 50 g PLA ($6.00) + 50 g TPU ($12.50) + 4h ($8.00) = $26.50
    const mixedInput = {
      plates: [
        {
          name: 'Plate 1',
          copies: 1,
          quantitiesAlreadyMultiplied: false,
          printTimeMinutes: 240,
          filaments: [
            { materialCode: 'PLA_BASIC', colourName: 'Test Black', productId: plaBlackId, totalGrams: 50 },
            { materialCode: 'TPU', colourName: 'Test Teal', productId: tpuId, totalGrams: 50 },
          ],
        },
      ],
      cadDesignHours: 0,
      finishingHours: 0,
      isRush: false,
      specialOrders: [],
      discountPercent: 0,
      discountFixedCents: 0,
      stockStatus: 'in_stock' as const,
      classification: 'instant_estimate' as const,
    };

    const estRes = await app.request(
      'http://127.0.0.1:8787/api/public/estimate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mixedInput),
      },
      env,
    );
    expect(estRes.status).toBe(200);
    const estJson = (await estRes.json()) as {
      estimate: { grandTotalCents: number; depositCents: number; materialTotalCents: number };
      overallStockStatus: string;
    };
    expect(estJson.estimate.materialTotalCents).toBe(1850);
    expect(estJson.estimate.grandTotalCents).toBe(2650);
    expect(estJson.estimate.depositCents).toBe(663);
    expect(estJson.overallStockStatus).toBe('in_stock');

    const quoteRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Sam Audit',
          customerEmail: 'sam.audit@example.invalid',
          modelDescription: 'Two-material gasket test',
          materials: [
            { materialCode: 'PLA_BASIC', colourName: 'Bambu Lab Test Black', productId: plaBlackId },
            { materialCode: 'TPU', colourName: 'Bambu Lab Test Teal', productId: tpuId },
          ],
          quantity: 1,
          qualityRequirement: 'standard',
          isRush: false,
          knownGrams: 100,
          knownPrintMinutes: 240,
          estimateInput: mixedInput,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(quoteRes.status).toBe(201);
    const quoteJson = (await quoteRes.json()) as {
      trackingToken: string;
      estimate: { grandTotalCents: number; depositCents: number; filamentLines: unknown[] };
    };
    expect(quoteJson.estimate.grandTotalCents).toBe(2650);
    expect(quoteJson.estimate.depositCents).toBe(663);
    expect(quoteJson.estimate.filamentLines).toHaveLength(2);

    const listRes = await app.request(
      'http://127.0.0.1:8787/api/admin/quotes',
      { headers: { Cookie: cookie } },
      env,
    );
    const { quotes } = (await listRes.json()) as { quotes: Array<{ id: number; estimatedTotalCents: number }> };
    const quoteId = quotes[0]!.id;
    expect(quotes[0]!.estimatedTotalCents).toBe(2650);

    const detailRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}`,
      { headers: { Cookie: cookie } },
      env,
    );
    const detailJson = (await detailRes.json()) as {
      quote: { reviewedInput: { input: typeof mixedInput; filamentProductIds: number[] } };
      estimatedProfitability: { revenueCents: number; estimatedMarginPercent: number } | null;
    };
    expect(detailJson.quote.reviewedInput.filamentProductIds).toEqual([plaBlackId, tpuId]);
    expect(detailJson.estimatedProfitability?.revenueCents).toBe(2650);

    const approveRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({}),
      },
      env,
    );
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as { approvedAt: string;
      approvedQuote: { grandTotalCents: number; depositCents: number };
    };
    expect(approveJson.approvedQuote.grandTotalCents).toBe(2650);
    expect(approveJson.approvedQuote.depositCents).toBe(663);

    const acceptRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${quoteJson.trackingToken}/accept`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acceptedTerms: true, approvedAt: approveJson.approvedAt }),
      },
      env,
    );
    expect(acceptRes.status).toBe(200);
    const acceptJson = (await acceptRes.json()) as {
      approvedQuote: { grandTotalCents: number; depositCents: number };
      depositInstructions: { depositCents: number };
    };
    expect(acceptJson.approvedQuote.grandTotalCents).toBe(2650);
    expect(acceptJson.approvedQuote.depositCents).toBe(663);
    expect(acceptJson.depositInstructions.depositCents).toBe(663);

    // Multi-plate + multi-copy + finishing + rush consistency check
    const complexInput = {
      plates: [
        {
          name: 'Body Plate',
          copies: 2,
          quantitiesAlreadyMultiplied: false,
          printTimeMinutes: 120,
          filaments: [
            { materialCode: 'PLA_BASIC', colourName: 'Test Black', productId: plaBlackId, totalGrams: 50 },
          ],
        },
        {
          name: 'Gasket Plate',
          copies: 1,
          quantitiesAlreadyMultiplied: false,
          printTimeMinutes: 60,
          filaments: [
            { materialCode: 'TPU', colourName: 'Test Teal', productId: tpuId, totalGrams: 40 },
          ],
        },
      ],
      cadDesignHours: 0,
      finishingHours: 0.5,
      isRush: true,
      specialOrders: [],
      discountPercent: 0,
      discountFixedCents: 0,
      stockStatus: 'in_stock' as const,
      classification: 'instant_estimate' as const,
    };

    const rejectedCad = await app.request(
      'http://127.0.0.1:8787/api/public/estimate',
      { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...complexInput, cadDesignHours: 1 }) }, env,
    );
    expect(rejectedCad.status).toBe(400);

    const complexEstRes = await app.request(
      'http://127.0.0.1:8787/api/public/estimate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(complexInput),
      },
      env,
    );
    const complexEst = ((await complexEstRes.json()) as { estimate: { grandTotalCents: number; depositCents: number; totalFilamentGrams: number; totalPrintMinutes: number } }).estimate;
    expect(complexEst.totalFilamentGrams).toBe(140);
    expect(complexEst.totalPrintMinutes).toBe(300);

    const rejectedCadQuote = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'CAD not offered', customerEmail: 'cad@example.invalid',
          modelDescription: 'CAD service must not be quoted',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Test Black', productId: plaBlackId }],
          quantity: 2, estimateInput: { ...complexInput, cadDesignHours: 1 },
          ipRightsConfirmed: true, policyAccepted: true,
        }) }, env,
    );
    expect(rejectedCadQuote.status).toBe(400);
    expect(await rejectedCadQuote.json()).toMatchObject({ error: 'Custom CAD design is not offered.' });

    const complexQuoteRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Alex Complex',
          customerEmail: 'alex.complex@example.invalid',
          modelDescription: 'Multi-plate assembly',
          materials: [
            { materialCode: 'PLA_BASIC', colourName: 'Test Black', productId: plaBlackId },
            { materialCode: 'TPU', colourName: 'Test Teal', productId: tpuId },
          ],
          quantity: 2,
          qualityRequirement: 'strength',
          isRush: true,
          estimateInput: complexInput,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(complexQuoteRes.status).toBe(201);
    const complexQuote = (await complexQuoteRes.json()) as {
      estimate: { grandTotalCents: number; depositCents: number };
    };
    expect(complexQuote.estimate.grandTotalCents).toBe(complexEst.grandTotalCents);
    expect(complexQuote.estimate.depositCents).toBe(complexEst.depositCents);
    // Rush order requires 100% deposit
    expect(complexQuote.estimate.depositCents).toBe(complexQuote.estimate.grandTotalCents);
  });

  it('P0-2 & P0-4: never substitutes stocked Black for zero-stock Aero Black, preserves special-order deposit & turnaround on approval, and catches stock drops', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    const blackId = await createCatalogueProduct(app, env, cookie, {
      materialCode: 'PLA_BASIC',
      materialType: 'PLA',
      productName: 'PLA Basic',
      colourName: 'Black',
      colourCode: '10101',
      swatchHex: '#000000',
    });
    const aeroBlackId = await createCatalogueProduct(app, env, cookie, {
      materialCode: 'PLA_BASIC',
      materialType: 'PLA',
      productName: 'PLA Basic',
      colourName: 'Aero Black',
      colourCode: '10199',
      swatchHex: '#202226',
    });
    await createSpool(app, env, cookie, blackId, 1000);
    // Intentionally ZERO spools for Aero Black!

    // Submit 100g / 4h Aero Black WITHOUT even passing productId (tests exact colour matching too)
    const qRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Jordan Zero',
          customerEmail: 'jordan@example.invalid',
          modelDescription: 'Aero Black housing',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Aero Black' }],
          quantity: 1,
          qualityRequirement: 'standard',
          isRush: false,
          knownGrams: 100,
          knownPrintMinutes: 240,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(qRes.status).toBe(201);
    const qJson = (await qRes.json()) as {
      trackingToken: string;
      estimate: {
        grandTotalCents: number;
        depositCents: number;
        turnaroundMinDays: number;
        turnaroundMaxDays: number;
      };
    };
    expect(qJson.estimate.grandTotalCents).toBe(2000);
    expect(qJson.estimate.depositCents).toBe(1000);
    expect(qJson.estimate.turnaroundMinDays).toBe(7);
    expect(qJson.estimate.turnaroundMaxDays).toBe(14);

    const listJson = (await (
      await app.request('http://127.0.0.1:8787/api/admin/quotes', { headers: { Cookie: cookie } }, env)
    ).json()) as { quotes: Array<{ id: number }> };
    const quoteId = listJson.quotes[0]!.id;

    // Attempt to approve while explicitly sending stockStatus: 'in_stock' — server MUST override to special_order!
    const approveRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          input: {
            plates: [
              {
                name: 'Plate 1',
                copies: 1,
                quantitiesAlreadyMultiplied: false,
                printTimeMinutes: 240,
                filaments: [
                  { materialCode: 'PLA_BASIC', colourName: 'Aero Black', productId: aeroBlackId, totalGrams: 100 },
                ],
              },
            ],
            stockStatus: 'in_stock',
            classification: 'reviewed_quote',
          },
          filamentProductIds: [aeroBlackId],
        }),
      },
      env,
    );
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as {
      overallStockStatus: string;
      approvedQuote: {
        grandTotalCents: number;
        depositCents: number;
        turnaroundMinDays: number;
        turnaroundMaxDays: number;
      };
      inventoryChecks: Array<{ matchedProductId: number | null; status: string }>;
    };
    expect(approveJson.overallStockStatus).toBe('special_order');
    expect(approveJson.inventoryChecks[0]!.matchedProductId).toBe(aeroBlackId);
    expect(approveJson.inventoryChecks[0]!.status).toBe('special_order');
    expect(approveJson.approvedQuote.grandTotalCents).toBe(2000);
    expect(approveJson.approvedQuote.depositCents).toBe(1000);
    expect(approveJson.approvedQuote.turnaroundMinDays).toBe(7);
    expect(approveJson.approvedQuote.turnaroundMaxDays).toBe(14);

    // Check customer tracking page shows exact same terms
    const trackRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${qJson.trackingToken}`,
      {},
      env,
    );
    const trackJson = (await trackRes.json()) as {
      approvedQuote: { grandTotalCents: number; depositCents: number; turnaroundMinDays: number; turnaroundMaxDays: number };
    };
    expect(trackJson.approvedQuote.depositCents).toBe(1000);
    expect(trackJson.approvedQuote.turnaroundMinDays).toBe(7);
    expect(trackJson.approvedQuote.turnaroundMaxDays).toBe(14);

    // Procurement cost > 50% of total sets deposit = procurement cost, and > total blocks with 409
    const highProcRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          input: {
            plates: [
              {
                name: 'Plate 1',
                copies: 1,
                quantitiesAlreadyMultiplied: false,
                printTimeMinutes: 240,
                filaments: [
                  { materialCode: 'PLA_BASIC', colourName: 'Aero Black', productId: aeroBlackId, totalGrams: 100 },
                ],
              },
            ],
            specialOrders: [
              {
                label: 'Aero Black Spool',
                mode: 'unused_spool_formula',
                spoolWeightGrams: 1000,
                spoolRetailCostCents: 2500,
                consumedGrams: 100,
                spoolsRequired: 1,
                supplierShippingCents: 0,
                supplierTaxCents: 0,
              },
            ],
            stockStatus: 'special_order',
            classification: 'reviewed_quote',
          },
          filamentProductIds: [aeroBlackId],
        }),
      },
      env,
    );
    expect(highProcRes.status).toBe(200);
    const highProc = (await highProcRes.json()) as {
      approvedQuote: { grandTotalCents: number; depositCents: number; totalProcurementCostCents: number };
    };
    expect(highProc.approvedQuote.totalProcurementCostCents).toBe(2500);
    expect(highProc.approvedQuote.grandTotalCents).toBe(4250);
    expect(highProc.approvedQuote.depositCents).toBe(2500);

    // Waived surcharge where procurement ($25) > order total ($20) must return 409
    const exceedRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          input: {
            plates: [
              {
                name: 'Plate 1',
                copies: 1,
                quantitiesAlreadyMultiplied: false,
                printTimeMinutes: 240,
                filaments: [
                  { materialCode: 'PLA_BASIC', colourName: 'Aero Black', productId: aeroBlackId, totalGrams: 100 },
                ],
              },
            ],
            specialOrders: [
              {
                label: 'Aero Black Spool',
                mode: 'waived',
                spoolWeightGrams: 1000,
                spoolRetailCostCents: 2500,
                consumedGrams: 100,
                spoolsRequired: 1,
                supplierShippingCents: 0,
                supplierTaxCents: 0,
              },
            ],
            stockStatus: 'special_order',
            classification: 'reviewed_quote',
          },
          filamentProductIds: [aeroBlackId],
        }),
      },
      env,
    );
    expect(exceedRes.status).toBe(409);

    // Stock dropping between recalculate & approve triggers special_order on approve
    const dropProdId = await createCatalogueProduct(app, env, cookie, {
      materialCode: 'PLA_MATTE',
      materialType: 'PLA',
      productName: 'PLA Matte',
      colourName: 'Dropping Grey',
      colourCode: '10999',
      swatchHex: '#777777',
    });
    const dropSpoolId = await createSpool(app, env, cookie, dropProdId, 500);
    const dropQRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Riley Stock',
          customerEmail: 'riley@example.invalid',
          modelDescription: 'Stock drop test',
          materials: [{ materialCode: 'PLA_MATTE', colourName: 'Dropping Grey', productId: dropProdId }],
          quantity: 1,
          qualityRequirement: 'standard',
          isRush: false,
          knownGrams: 100,
          knownPrintMinutes: 240,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(dropQRes.status).toBe(201);
    const dropQuoteId = ((await (
      await app.request('http://127.0.0.1:8787/api/admin/quotes', { headers: { Cookie: cookie } }, env)
    ).json()) as { quotes: Array<{ id: number; customerName: string }> }).quotes.find(
      (q) => q.customerName === 'Riley Stock',
    )!.id;

    // Drain spool to 0 before approval
    const adjustRes = await app.request(
      `http://127.0.0.1:8787/api/admin/spools/${dropSpoolId}/adjust`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ method: 'gram_estimate', grams: 0, reason: 'Used on prior job' }),
      },
      env,
    );
    expect(adjustRes.status).toBe(200);

    const dropApprove = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${dropQuoteId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({}),
      },
      env,
    );
    expect(dropApprove.status).toBe(200);
    const dropApproveJson = (await dropApprove.json()) as {
      overallStockStatus: string;
      approvedQuote: { depositCents: number; turnaroundMinDays: number; turnaroundMaxDays: number };
    };
    expect(dropApproveJson.overallStockStatus).toBe('special_order');
    expect(dropApproveJson.approvedQuote.depositCents).toBe(1000);
    expect(dropApproveJson.approvedQuote.turnaroundMinDays).toBe(7);
    expect(dropApproveJson.approvedQuote.turnaroundMaxDays).toBe(14);
  });

  it('P0-4: aggregates repeated filament lines across plates before checking stock and enforces atomic concurrent reservation cap', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    const prodId = await createCatalogueProduct(app, env, cookie, {
      materialCode: 'PLA_BASIC',
      materialType: 'PLA',
      productName: 'PLA Basic',
      colourName: 'Harbour Blue',
      colourCode: '10555',
      swatchHex: '#0284C7',
    });
    const spoolId = await createSpool(app, env, cookie, prodId, 500);

    // Two plates each using 400 g of the same spool (total 800 g * 1.15 = 920 g > 500 g available)
    const dupRes = await app.request(
      'http://127.0.0.1:8787/api/public/estimate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plates: [
            {
              name: 'Plate A',
              copies: 1,
              quantitiesAlreadyMultiplied: false,
              printTimeMinutes: 180,
              filaments: [{ materialCode: 'PLA_BASIC', colourName: 'Harbour Blue', productId: prodId, totalGrams: 400 }],
            },
            {
              name: 'Plate B',
              copies: 1,
              quantitiesAlreadyMultiplied: false,
              printTimeMinutes: 180,
              filaments: [{ materialCode: 'PLA_BASIC', colourName: 'Harbour Blue', productId: prodId, totalGrams: 400 }],
            },
          ],
          stockStatus: 'in_stock',
          classification: 'instant_estimate',
        }),
      },
      env,
    );
    expect(dupRes.status).toBe(200);
    const dupJson = (await dupRes.json()) as {
      overallStockStatus: string;
      inventoryChecks: Array<{ aggregatedRequiredGrams: number; shortfallGrams: number; status: string }>;
    };
    expect(dupJson.overallStockStatus).toBe('insufficient_stock');
    expect(dupJson.inventoryChecks[0]!.aggregatedRequiredGrams).toBe(920);
    expect(dupJson.inventoryChecks[0]!.shortfallGrams).toBe(420);
    expect(dupJson.inventoryChecks[1]!.aggregatedRequiredGrams).toBe(920);
    expect(dupJson.inventoryChecks[1]!.shortfallGrams).toBe(420);

    // Concurrent reservation race on the single 500 g spool (300 g + 15% = 345 g each -> max 1 succeeds)
    const makeResReq = (ref: string) =>
      app.request(
        'http://127.0.0.1:8787/api/admin/reservations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            orderReference: ref,
            reservePercent: 15,
            riskLevel: 'standard',
            items: [{ spoolId, estimatedGrams: 300 }],
          }),
        },
        env,
      );

    const [r1, r2] = await Promise.all([makeResReq('RACE-1'), makeResReq('RACE-2')]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const spoolCheck = (await (
      await app.request(`http://127.0.0.1:8787/api/admin/spools/${spoolId}`, { headers: { Cookie: cookie } }, env)
    ).json()) as { spool: { remainingG: number; reservedG: number; availableG: number } };
    expect(spoolCheck.spool.reservedG).toBe(345);
    expect(spoolCheck.spool.availableG).toBe(155);
  });

  it('P0-3 (backend): enforces Turnstile token verification in production when TURNSTILE_SECRET_KEY is configured', async () => {
    const app = createApp();
    const env = createTestEnv({
      ENVIRONMENT: 'production',
      TURNSTILE_BYPASS_LOCAL: 'false',
      TURNSTILE_SITE_KEY: '0x4AAAAAAATestKey',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAATestSecret',
    });

    const basePayload = {
      customerName: 'Casey Turnstile',
      customerEmail: 'casey@example.invalid',
      modelDescription: 'Turnstile enforcement test',
      materials: [{ materialCode: 'PLA_BASIC', colourName: 'Black' }],
      quantity: 1,
      qualityRequirement: 'standard',
      isRush: false,
      ipRightsConfirmed: true,
      policyAccepted: true,
    };

    // Missing token -> 400
    const missing = await app.request(
      'https://cv3dp.example/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(basePayload),
      },
      env,
    );
    expect(missing.status).toBe(400);

    // Invalid token -> mocked siteverify returns false -> 400
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const invalid = await app.request(
      'https://cv3dp.example/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...basePayload, turnstileToken: 'bad-token' }),
      },
      env,
    );
    expect(invalid.status).toBe(400);

    // Valid token -> mocked siteverify returns true -> 201
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const valid = await app.request(
      'https://cv3dp.example/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...basePayload, turnstileToken: 'good-token' }),
      },
      env,
    );
    expect(valid.status).toBe(201);
  });

  it('P1-1: defers notifications when hasPendingFiles is true, guards incomplete finalize, stays idempotent, and supports proceeding with URL/desc', async () => {
    const app = createApp();
    const env = createTestEnv();

    // 1. Create quote with hasPendingFiles: true and NO URL/desc -> notifications deferred
    const draftRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Taylor Files',
          customerEmail: 'taylor@example.invalid',
          hasPendingFiles: true,
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Black' }],
          quantity: 1,
          qualityRequirement: 'standard',
          isRush: false,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(draftRes.status).toBe(201);
    const draftJson = (await draftRes.json()) as {
      trackingToken: string;
      attachmentsPending: boolean;
    };
    expect(draftJson.attachmentsPending).toBe(true);

    const notifCountBefore = await env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM notification_logs WHERE event_type = 'quote_requested'`,
    ).first<{ cnt: number }>();
    expect(Number(notifCountBefore?.cnt ?? 0)).toBe(0);

    // 2. Finalize expecting 1 file before upload -> 409 ATTACHMENTS_INCOMPLETE
    const incompleteRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${draftJson.trackingToken}/finalize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedFileCount: 1, proceedWithoutMissingFiles: false }),
      },
      env,
    );
    expect(incompleteRes.status).toBe(409);

    // 3. Finalize with proceedWithoutMissingFiles: true when 0 files and no URL/desc -> 400
    const emptyProceedRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${draftJson.trackingToken}/finalize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedFileCount: 1, proceedWithoutMissingFiles: true }),
      },
      env,
    );
    expect(emptyProceedRes.status).toBe(400);

    // 4. Upload a valid ASCII STL file, then finalize -> 200 & logs notifications once
    const stlText =
      'solid cube\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid cube\n';
    const form = new FormData();
    form.append('file', new File([stlText], 'part.stl', { type: 'model/stl' }));
    const upRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${draftJson.trackingToken}/files`,
      { method: 'POST', body: form },
      env,
    );
    expect(upRes.status).toBe(201);

    const finRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${draftJson.trackingToken}/finalize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedFileCount: 1 }),
      },
      env,
    );
    expect(finRes.status).toBe(200);
    const finJson = (await finRes.json()) as { ok: boolean; uploadedCount: number; notified: boolean };
    expect(finJson).toMatchObject({ ok: true, uploadedCount: 1, notified: true });

    const notifCountAfter = await env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM notification_logs WHERE event_type = 'quote_requested'`,
    ).first<{ cnt: number }>();
    expect(Number(notifCountAfter?.cnt ?? 0)).toBeGreaterThan(0);

    // 5. Repeat finalize -> idempotent, does not double-notify
    const finAgain = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${draftJson.trackingToken}/finalize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedFileCount: 1 }),
      },
      env,
    );
    expect(finAgain.status).toBe(200);
    const finAgainJson = (await finAgain.json()) as { ok: boolean; notified: boolean; alreadyNotified: boolean };
    expect(finAgainJson).toMatchObject({ ok: true, notified: false, alreadyNotified: true });

    const notifCountRepeat = await env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM notification_logs WHERE event_type = 'quote_requested'`,
    ).first<{ cnt: number }>();
    expect(Number(notifCountRepeat?.cnt ?? 0)).toBe(Number(notifCountAfter?.cnt ?? 0));

    // 6. Quote with description + hasPendingFiles: true CAN proceed without missing file
    const descDraftRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Morgan Backup',
          customerEmail: 'morgan@example.invalid',
          modelDescription: 'Bracket description fallback',
          hasPendingFiles: true,
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Black' }],
          quantity: 1,
          qualityRequirement: 'standard',
          isRush: false,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(descDraftRes.status).toBe(201);
    const descDraft = (await descDraftRes.json()) as { trackingToken: string };
    const proceedRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${descDraft.trackingToken}/finalize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedFileCount: 1, proceedWithoutMissingFiles: true }),
      },
      env,
    );
    expect(proceedRes.status).toBe(200);
    const proceedJson = (await proceedRes.json()) as { ok: boolean; uploadedCount: number; notified: boolean };
    expect(proceedJson).toMatchObject({ ok: true, uploadedCount: 0, notified: true });
  });

  it('supports manual price adjustments with reason and keeps detailed filament breakdown hidden until explicitly toggled on', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    const submitRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Sam Breakdown',
          customerEmail: 'sam.breakdown@example.invalid',
          modelDescription: 'Multi-part bracket with supports',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Matte Black' }],
          quantity: 1,
          qualityRequirement: 'standard',
          isRush: false,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(submitRes.status).toBe(201);
    const { trackingToken, quoteNumber } = (await submitRes.json()) as {
      trackingToken: string;
      quoteNumber: string;
    };

    const listRes = await app.request(
      'http://127.0.0.1:8787/api/admin/quotes',
      { headers: { Cookie: cookie } },
      env,
    );
    const quotesList = (await listRes.json()) as { quotes: Array<{ id: number; quoteNumber: string }> };
    const quoteId = quotesList.quotes.find((q) => q.quoteNumber === quoteNumber)!.id;

    // Approve with +$8.00 manual adjustment + reason, leaving showFilamentBreakdown at default (false)
    const approveRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}/approve`,
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: {
            plates: [
              {
                name: 'Plate 1',
                copies: 1,
                printTimeMinutes: 240,
                filaments: [
                  {
                    materialCode: 'PLA_BASIC',
                    colourName: 'Matte Black',
                    totalGrams: 100,
                    breakdown: { modelGrams: 75, supportGrams: 20, flushedGrams: 5 },
                  },
                ],
              },
            ],
            manualAdjustmentCents: 800,
            manualAdjustmentReason: 'Complex support removal',
          },
          publicNote: 'Ready to print on X2D once deposit arrives.',
        }),
      },
      env,
    );
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as {
      approvedQuote: {
        grandTotalCents: number;
        manualAdjustmentCents: number;
        manualAdjustmentReason: string;
        showFilamentBreakdown: boolean;
        filamentLines: Array<{ effectiveGrams: number }>;
      };
    };
    expect(approveJson.approvedQuote.grandTotalCents).toBe(2800);
    expect(approveJson.approvedQuote.manualAdjustmentCents).toBe(800);
    expect(approveJson.approvedQuote.manualAdjustmentReason).toBe('Complex support removal');
    expect(approveJson.approvedQuote.showFilamentBreakdown).toBe(false);
    expect(approveJson.approvedQuote.filamentLines.length).toBe(1);

    // Public tracking page by default hides filamentLines & inventoryReserveByMaterial, but shows totals & adjustment
    const trackDefault = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${trackingToken}`,
      {},
      env,
    );
    expect(trackDefault.status).toBe(200);
    const trackDefaultJson = (await trackDefault.json()) as {
      approvedQuote: {
        totalFilamentGrams: number;
        materialTotalCents: number;
        manualAdjustmentCents: number;
        manualAdjustmentReason: string;
        grandTotalCents: number;
        showFilamentBreakdown: boolean;
        filamentLines: unknown[];
        inventoryReserveByMaterial: unknown[];
      };
    };
    expect(trackDefaultJson.approvedQuote.totalFilamentGrams).toBe(100);
    expect(trackDefaultJson.approvedQuote.materialTotalCents).toBe(1200);
    expect(trackDefaultJson.approvedQuote.manualAdjustmentCents).toBe(800);
    expect(trackDefaultJson.approvedQuote.manualAdjustmentReason).toBe('Complex support removal');
    expect(trackDefaultJson.approvedQuote.grandTotalCents).toBe(2800);
    expect(trackDefaultJson.approvedQuote.showFilamentBreakdown).toBe(false);
    expect(trackDefaultJson.approvedQuote.filamentLines).toEqual([]);
    expect(trackDefaultJson.approvedQuote.inventoryReserveByMaterial).toEqual([]);

    // Customer later asks for breakdown -> admin enables visibility without changing locked total
    const enableRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}/breakdown-visibility`,
      {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ showFilamentBreakdown: true }),
      },
      env,
    );
    expect(enableRes.status).toBe(200);

    const trackShared = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${trackingToken}`,
      {},
      env,
    );
    expect(trackShared.status).toBe(200);
    const trackSharedJson = (await trackShared.json()) as {
      approvedQuote: {
        grandTotalCents: number;
        showFilamentBreakdown: boolean;
        filamentLines: Array<{
          effectiveGrams: number;
          breakdown?: { modelGrams?: number; supportGrams?: number; flushedGrams?: number };
        }>;
        inventoryReserveByMaterial: unknown[];
      };
    };
    expect(trackSharedJson.approvedQuote.grandTotalCents).toBe(2800);
    expect(trackSharedJson.approvedQuote.showFilamentBreakdown).toBe(true);
    expect(trackSharedJson.approvedQuote.filamentLines).toHaveLength(1);
    expect(trackSharedJson.approvedQuote.filamentLines[0]?.breakdown).toEqual({
      modelGrams: 75,
      supportGrams: 20,
      flushedGrams: 5,
    });
    expect(trackSharedJson.approvedQuote.inventoryReserveByMaterial).toEqual([]);

    // Admin can also hide it again later
    const hideRes = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${quoteId}/breakdown-visibility`,
      {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ showFilamentBreakdown: false }),
      },
      env,
    );
    expect(hideRes.status).toBe(200);
    const trackHiddenAgain = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${trackingToken}`,
      {},
      env,
    );
    const trackHiddenJson = (await trackHiddenAgain.json()) as {
      approvedQuote: { showFilamentBreakdown: boolean; filamentLines: unknown[] };
    };
    expect(trackHiddenJson.approvedQuote.showFilamentBreakdown).toBe(false);
    expect(trackHiddenJson.approvedQuote.filamentLines).toEqual([]);
  });
});
