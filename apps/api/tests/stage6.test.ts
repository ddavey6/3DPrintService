import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function makeEnv(): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    PUBLIC_BASE_URL: 'https://test.cv3dp.local',
    TURNSTILE_BYPASS_LOCAL: 'true',
    SESSION_SECRET: 'test-session-secret-stage6-1122334455',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@example.invalid',
    ADMIN_BOOTSTRAP_PASSWORD: 'TestOwnerPassword!2026',
  };
}

async function loginAdmin(app: ReturnType<typeof createApp>, env: Env): Promise<string> {
  const resp = await app.request(
    'https://test.cv3dp.local/api/admin/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: env.ADMIN_BOOTSTRAP_EMAIL,
        password: env.ADMIN_BOOTSTRAP_PASSWORD,
      }),
    },
    env,
  );
  expect(resp.status).toBe(200);
  return resp.headers.get('set-cookie')?.split(';')[0] ?? '';
}

describe('Stage 6 operating expenses, maintenance, labour, profitability & tax reports', () => {
  it('enforces admin auth on all Stage 6 endpoints and scrubs finance settings from public config', async () => {
    const app = createApp();
    const env = makeEnv();

    const guarded: Array<[string, string]> = [
      ['GET', '/api/admin/expenses'],
      ['POST', '/api/admin/expenses'],
      ['GET', '/api/admin/maintenance'],
      ['POST', '/api/admin/maintenance'],
      ['GET', '/api/admin/labour'],
      ['POST', '/api/admin/labour'],
      ['GET', '/api/admin/reports/summary'],
      ['GET', '/api/admin/orders/1/profitability'],
    ];
    for (const [method, path] of guarded) {
      const r = await app.request(`https://test.cv3dp.local${path}`, { method }, env);
      expect(r.status).toBe(401);
    }

    const pubRes = await app.request('https://test.cv3dp.local/api/public/config', {}, env);
    expect(pubRes.status).toBe(200);
    const pubText = await pubRes.text();
    expect(pubText).not.toContain('finance');
    expect(pubText).not.toContain('electricityRateCentsPerKwh');
    expect(pubText).not.toContain('labourHourlyRateCents');
    expect(pubText).not.toContain('failedPrintContingencyPercent');
  });

  it('tracks expenses CRUD, auto-links maintenance to one expense row, and separates business vs personal labour', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const today = new Date().toISOString().slice(0, 10);

    // 1. Create, update, filter, and delete an expense
    const createRes = await app.request(
      'https://test.cv3dp.local/api/admin/expenses',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          expenseDate: today,
          category: 'filament_purchase',
          vendor: 'Bambu Lab Canada',
          description: 'PLA Basic Black 1kg',
          amountCents: 2299,
          taxCents: 276,
          paymentMethod: 'card',
          receiptReference: 'BL-9901',
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const { id: expId } = (await createRes.json()) as { id: number };

    const patchRes = await app.request(
      `https://test.cv3dp.local/api/admin/expenses/${expId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ description: 'PLA Basic Black 1kg (Verified)' }),
      },
      env,
    );
    expect(patchRes.status).toBe(200);

    // 2. Maintenance log auto-creates ONE linked maintenance_parts expense
    const maintRes = await app.request(
      'https://test.cv3dp.local/api/admin/maintenance',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          printerId: 1,
          performedAt: today,
          componentType: 'nozzle',
          title: '0.4mm Hardened Steel Nozzle',
          costCents: 1999,
          recordExpense: true,
        }),
      },
      env,
    );
    expect(maintRes.status).toBe(201);
    const maintJson = (await maintRes.json()) as { id: number; expenseId: number | null };
    expect(maintJson.expenseId).toBeGreaterThan(0);

    const listExp = (await (
      await app.request('https://test.cv3dp.local/api/admin/expenses?category=maintenance_parts', { headers: { Cookie: cookie } }, env)
    ).json()) as { expenses: Array<{ id: number; amountCents: number }> };
    expect(listExp.expenses).toHaveLength(1);
    expect(listExp.expenses[0]?.id).toBe(maintJson.expenseId);
    expect(listExp.expenses[0]?.amountCents).toBe(1999);

    // 3. Labour logs: default $30/hr business + personal excluded from cost
    const labBiz = await app.request(
      'https://test.cv3dp.local/api/admin/labour',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ workDate: today, taskType: 'slicing', minutes: 30 }),
      },
      env,
    );
    expect(labBiz.status).toBe(201);
    const labBizJson = (await labBiz.json()) as { hourlyRateCents: number; costCents: number };
    expect(labBizJson).toMatchObject({ hourlyRateCents: 3000, costCents: 1500 });

    const labPers = await app.request(
      'https://test.cv3dp.local/api/admin/labour',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ workDate: today, taskType: 'finishing', minutes: 20, isPersonal: true }),
      },
      env,
    );
    expect(labPers.status).toBe(201);
    expect(((await labPers.json()) as { costCents: number }).costCents).toBe(0);

    const delRes = await app.request(
      `https://test.cv3dp.local/api/admin/expenses/${expId}`,
      { method: 'DELETE', headers: { Cookie: cookie } },
      env,
    );
    expect(delRes.status).toBe(200);
  });

  it('computes accurate realized vs estimated profitability without double-counting contingency, separates deposits & personal prints, and tracks BC PST / CRA GST thresholds', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const today = new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();

    // Seed product + sale spool (purchase $18.00 vs retail replacement $26.00)
    const catRes = await app.request(
      'https://test.cv3dp.local/api/admin/catalogue',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          manufacturer: 'Bambu Lab',
          materialCode: 'PLA_BASIC',
          materialType: 'PLA',
          productName: 'PLA Basic',
          colourName: 'Sale Teal',
          swatchHex: '#0d8a82',
          nominalWeightG: 1000,
          emptySpoolWeightG: 250,
          retailPriceCadCents: 2600,
          format: 'spool',
          amsCompatible: true,
          specialOrderable: true,
          isActive: true,
        }),
      },
      env,
    );
    const { id: productId } = (await catRes.json()) as { id: number };
    const spRes = await app.request(
      'https://test.cv3dp.local/api/admin/spools',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          productId,
          originalWeightG: 1000,
          remainingG: 1000,
          emptySpoolWeightG: 250,
          purchaseCostCadCents: 1800,
          retailReplacementCadCents: 2600,
          location: 'x2d_ams',
          status: 'active',
        }),
      },
      env,
    );
    const { id: spoolId } = (await spRes.json()) as { id: number };

    // Create Order #1 (completed, $20.00) and Order #2 (active deposit_received, $10.00 deposit held)
    const q1 = await app.request(
      'https://test.cv3dp.local/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Completed Buyer',
          customerEmail: 'done@example.invalid',
          externalModelUrl: 'https://makerworld.com/en/models/11111',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Sale Teal', productId }],
          quantity: 1,
          knownGrams: 100,
          knownPrintMinutes: 240,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(q1.status).toBe(201);
    const q1Row = await env.DB.prepare('SELECT id FROM quotes ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    const q1Id = q1Row!.id;
    await env.DB.prepare(
      `UPDATE quotes SET status = 'completed', approved_total_cents = 2000, completed_at = ?1, assigned_printer_id = 1,
       approved_quote_json = ?2 WHERE id = ?3`,
    )
      .bind(
        nowIso,
        JSON.stringify({ totalFilamentGrams: 100, totalPrintMinutes: 240, specialOrderSurchargeCents: 0, cadDesignCents: 0 }),
        q1Id,
      )
      .run();
    await env.DB.prepare(
      `INSERT INTO payments (quote_id, entry_type, method, amount_cents, currency, reference_code, received_at, created_at)
       VALUES (?1, 'final_balance', 'interac_etransfer', 2000, 'CAD', 'REF-DONE', ?2, ?2)`,
    )
      .bind(q1Id, nowIso)
      .run();

    // Order #2 (active with $10 deposit held — NOT completed revenue!)
    await app.request(
      'https://test.cv3dp.local/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Active Deposit Buyer',
          customerEmail: 'dep@example.invalid',
          externalModelUrl: 'https://makerworld.com/en/models/22222',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Sale Teal', productId }],
          quantity: 1,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    const q2Row = await env.DB.prepare('SELECT id FROM quotes ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    await env.DB.prepare(
      `UPDATE quotes SET status = 'deposit_received', approved_total_cents = 4000 WHERE id = ?1`,
    )
      .bind(q2Row!.id)
      .run();
    await env.DB.prepare(
      `INSERT INTO payments (quote_id, entry_type, method, amount_cents, currency, reference_code, received_at, created_at)
       VALUES (?1, 'deposit', 'interac_etransfer', 1000, 'CAD', 'REF-DEP', ?2, ?2)`,
    )
      .bind(q2Row!.id, nowIso)
      .run();

    // Deductions: 100g business (Order #1), 20g failed (Order #1), 40g personal print
    for (const [method, grams, isPersonal, qId] of [
      ['business_print', 100, false, q1Id],
      ['failed_print', 20, false, q1Id],
      ['personal_print', 40, true, null],
    ] as const) {
      const adj = await app.request(
        `https://test.cv3dp.local/api/admin/spools/${spoolId}/adjust`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            method,
            deductGrams: grams,
            reason: method,
            quoteId: qId ?? undefined,
          }),
        },
        env,
      );
      expect(adj.status).toBe(200);
      if (isPersonal) {
        // sanity check handled by adjust endpoint
      }
    }

    // Labour: 30 min business on Order #1 ($15.00), maintenance $25.00
    await app.request(
      'https://test.cv3dp.local/api/admin/labour',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ quoteId: q1Id, workDate: today, taskType: 'finishing', minutes: 30 }),
      },
      env,
    );
    await app.request(
      'https://test.cv3dp.local/api/admin/maintenance',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          printerId: 1,
          performedAt: today,
          componentType: 'build_plate',
          title: 'PEI Textured Plate',
          costCents: 2500,
          recordExpense: true,
        }),
      },
      env,
    );

    // Check per-order profitability
    const profRes = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${q1Id}/profitability`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(profRes.status).toBe(200);
    const prof = (await profRes.json()) as {
      estimated: { failedPrintContingencyCents: number };
      realized: {
        contingencyCents: number;
        actualPurchaseMaterialCostCents: number;
        retailReplacementMaterialCostCents: number;
        actualFailedPrintCostCents: number;
        labourCostCents: number;
      };
    };
    expect(prof.estimated.failedPrintContingencyCents).toBeGreaterThan(0);
    expect(prof.realized.contingencyCents).toBe(0);
    expect(prof.realized.actualPurchaseMaterialCostCents).toBe(180);
    expect(prof.realized.retailReplacementMaterialCostCents).toBe(260);
    expect(prof.realized.actualFailedPrintCostCents).toBe(52);
    expect(prof.realized.labourCostCents).toBe(1500);

    // Check full period report
    const repRes = await app.request(
      'https://test.cv3dp.local/api/admin/reports/summary?period=all_time',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(repRes.status).toBe(200);
    const rep = (await repRes.json()) as {
      revenueAndDeposits: { completedOrderRevenueCents: number; depositsHeldCents: number; netCashCollectedCents: number };
      personalPrinting: { revenueCents: number; gramsUsed: number };
      realizedSummary: {
        contingencyCents: number;
        actualPurchaseMaterialCostCents: number;
        retailReplacementMaterialCostCents: number;
        actualFailedPrintCostCents: number;
        maintenanceExpensesCents: number;
        labourCostCents: number;
      };
      inventoryValuation: { purchaseCostValueCents: number; retailReplacementValueCents: number };
      taxThresholds: { bcPst: { status: string }; craGst: { status: string } };
    };
    expect(rep.revenueAndDeposits.completedOrderRevenueCents).toBe(2000);
    expect(rep.revenueAndDeposits.depositsHeldCents).toBe(1000);
    expect(rep.revenueAndDeposits.netCashCollectedCents).toBe(3000);
    expect(rep.personalPrinting.revenueCents).toBe(0);
    expect(rep.personalPrinting.gramsUsed).toBe(40);
    expect(rep.realizedSummary.contingencyCents).toBe(0);
    expect(rep.realizedSummary.actualPurchaseMaterialCostCents).toBe(180);
    expect(rep.realizedSummary.retailReplacementMaterialCostCents).toBe(260);
    expect(rep.realizedSummary.actualFailedPrintCostCents).toBe(52);
    expect(rep.realizedSummary.maintenanceExpensesCents).toBe(2500);
    expect(rep.realizedSummary.labourCostCents).toBe(1500);
    expect(rep.inventoryValuation.purchaseCostValueCents).toBeLessThan(
      rep.inventoryValuation.retailReplacementValueCents,
    );
    expect(rep.taxThresholds.bcPst.status).toBe('ok');
    expect(rep.taxThresholds.craGst.status).toBe('ok');

    // Cross BC PST threshold ($8,500 warning -> $31,000 both exceeded)
    await env.DB.prepare(`UPDATE quotes SET approved_total_cents = 850000 WHERE id = ?1`).bind(q1Id).run();
    const warnRep = (await (
      await app.request('https://test.cv3dp.local/api/admin/reports/summary?period=annual', { headers: { Cookie: cookie } }, env)
    ).json()) as { taxThresholds: { bcPst: { status: string }; craGst: { status: string } } };
    expect(warnRep.taxThresholds.bcPst.status).toBe('warning');
    expect(warnRep.taxThresholds.craGst.status).toBe('ok');

    await env.DB.prepare(`UPDATE quotes SET approved_total_cents = 3100000 WHERE id = ?1`).bind(q1Id).run();
    const excRep = (await (
      await app.request('https://test.cv3dp.local/api/admin/reports/summary?period=annual', { headers: { Cookie: cookie } }, env)
    ).json()) as { taxThresholds: { bcPst: { status: string }; craGst: { status: string } } };
    expect(excRep.taxThresholds.bcPst.status).toBe('exceeded');
    expect(excRep.taxThresholds.craGst.status).toBe('exceeded');
  });
});
