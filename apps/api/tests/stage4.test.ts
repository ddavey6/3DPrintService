import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_BUSINESS_SETTINGS } from '@cv3dp/core';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function makeEnv(overrides?: Partial<Env>): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    PUBLIC_BASE_URL: 'https://test.cv3dp.local',
    TURNSTILE_BYPASS_LOCAL: 'true',
    SESSION_SECRET: 'test-session-secret-stage4-0987654321',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@example.invalid',
    ADMIN_BOOTSTRAP_PASSWORD: 'TestOwnerPassword!2026',
    ...overrides,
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

async function setupSeededSpoolAndAcceptedOrder(
  app: ReturnType<typeof createApp>,
  env: Env,
  cookie: string,
  colourName = 'Jet Black',
  bambuStudioReviewed?: boolean,
) {
  // Ensure a catalogue product + active 1000 g spool exist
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
        colourName,
        colourCode: '10101',
        swatchHex: '#161616',
        nominalWeightG: 1000,
        emptySpoolWeightG: 250,
        retailPriceCadCents: 2599,
        format: 'spool',
        amsCompatible: true,
        specialOrderable: true,
        isActive: true,
      }),
    },
    env,
  );
  expect(catRes.status).toBe(201);
  const { id: productId } = (await catRes.json()) as { id: number };

  const spoolRes = await app.request(
    'https://test.cv3dp.local/api/admin/spools',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        productId,
        originalWeightG: 1000,
        remainingG: 1000,
        emptySpoolWeightG: 250,
        location: 'x2d_ams',
        status: 'active',
      }),
    },
    env,
  );
  expect(spoolRes.status).toBe(201);
  const { id: spoolId, spoolCode } = (await spoolRes.json()) as { id: number; spoolCode: string };

  // Set custom private pickup address so we can assert privacy guard strictly
  const setRes = await app.request(
    'https://test.cv3dp.local/api/admin/settings',
    { headers: { Cookie: cookie } },
    env,
  );
  const { settings } = (await setRes.json()) as { settings: Record<string, unknown> };
  const secretAddress = '42 Secret Cedar Lane, Courtenay, BC';
  await app.request(
    'https://test.cv3dp.local/api/admin/settings',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        ...settings,
        privatePickupAddress: secretAddress,
        interacEmail: 'etransfer@example.invalid',
      }),
    },
    env,
  );

  // Customer submits quote request
  const submitRes = await app.request(
    'https://test.cv3dp.local/api/public/quotes',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Alex Mercer',
        customerEmail: 'alex@example.invalid',
        externalModelUrl: 'https://makerworld.com/en/models/12345',
        materials: [{ materialCode: 'PLA_BASIC', colourName, productId }],
        quantity: 1,
        ipRightsConfirmed: true,
        policyAccepted: true,
      }),
    },
    env,
  );
  expect(submitRes.status).toBe(201);
  const created = (await submitRes.json()) as { trackingToken: string; quoteNumber: string };

  const listRes = await app.request(
    'https://test.cv3dp.local/api/admin/quotes',
    { headers: { Cookie: cookie } },
    env,
  );
  const { quotes } = (await listRes.json()) as { quotes: Array<{ id: number; quoteNumber: string }> };
  const quoteId = quotes.find((q) => q.quoteNumber === created.quoteNumber)!.id;

  // Admin recalculates & approves (100 g PLA Basic = $12.00, 4h = $8.00 -> Total $20.00, Deposit $5.00)
  const calcInput = {
    plates: [
      {
        name: 'Plate 1',
        copies: 1,
        quantitiesAlreadyMultiplied: false,
        printTimeMinutes: 240,
        filaments: [{ materialCode: 'PLA_BASIC', colourName, totalGrams: 100 }],
      },
    ],
    isRush: false,
    classification: 'reviewed_quote',
  };

  if (bambuStudioReviewed !== undefined) {
    for (const action of ['recalculate', 'approve']) {
      const forbidden = await app.request(
        `https://test.cv3dp.local/api/admin/quotes/${quoteId}/${action}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ input: { ...calcInput, cadDesignHours: 1 }, filamentProductIds: [productId] }) },
        env,
      );
      expect(forbidden.status).toBe(400);
    }
  }

  const recalcRes = await app.request(
    `https://test.cv3dp.local/api/admin/quotes/${quoteId}/recalculate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        input: calcInput,
        filamentProductIds: [productId],
        saveAsPrepared: true,
      }),
    },
    env,
  );
  expect(recalcRes.status).toBe(200);

  const approveRes = await app.request(
    `https://test.cv3dp.local/api/admin/quotes/${quoteId}/approve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        input: calcInput,
        filamentProductIds: [productId],
        expiryDays: 14,
        ...(bambuStudioReviewed === undefined ? {} : { bambuStudioReviewed }),
      }),
    },
    env,
  );
  expect(approveRes.status).toBe(200);

  const trackedBefore = await app.request(
    `https://test.cv3dp.local/api/public/quotes/${created.trackingToken}`, {}, env,
  );
  expect(trackedBefore.status).toBe(200);
  expect(await trackedBefore.json()).toMatchObject({
    approvedQuote: { bambuStudioReviewed: bambuStudioReviewed === true },
    bcDisclosure: { contactEmail: DEFAULT_BUSINESS_SETTINGS.contactEmail },
  });

  // Customer accepts reviewed quote
  const acceptRes = await app.request(
    `https://test.cv3dp.local/api/public/quotes/${created.trackingToken}/accept`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acceptedTerms: true, approvedAt: (await approveRes.json() as { approvedAt: string }).approvedAt, customerNote: 'Thanks!' }),
    },
    env,
  );
  expect(acceptRes.status).toBe(200);
  const acceptJson = (await acceptRes.json()) as {
    status: string;
    bcDisclosure: { bcSupplyDate: string; totalCents: number; depositCents: number };
  };
  expect(acceptJson.status).toBe('awaiting_deposit');
  expect(acceptJson.bcDisclosure.totalCents).toBe(2000);
  expect(acceptJson.bcDisclosure.depositCents).toBe(500);
  expect(acceptJson.bcDisclosure.bcSupplyDate).toBeTruthy();
  const trackedAfter = await app.request(
    `https://test.cv3dp.local/api/public/quotes/${created.trackingToken}`, {}, env,
  );
  expect(await trackedAfter.json()).toMatchObject({
    status: 'awaiting_deposit',
    approvedQuote: { bambuStudioReviewed: bambuStudioReviewed === true },
    bcDisclosure: { contactEmail: DEFAULT_BUSINESS_SETTINGS.contactEmail },
    paymentHistory: [],
  });

  return {
    productId,
    spoolId,
    spoolCode,
    quoteId,
    quoteNumber: created.quoteNumber,
    trackingToken: created.trackingToken,
    secretAddress,
  };
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('CV3DP Stage 4 API — orders, Interac e-Transfer payments, pickup privacy & notifications', () => {
  it.each([undefined, true])('prelaunch: approval and acceptance record explicit Bambu review (%s), with no payments', async (verified) => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const order = await setupSeededSpoolAndAcceptedOrder(app, env, cookie, 'Prelaunch Black', verified);
    const original = await env.DB.prepare('SELECT acceptance_snapshot_json FROM quotes WHERE id = ?1')
      .bind(order.quoteId).first<{ acceptance_snapshot_json: string }>();
    // Simulate a historical accepted quote with no review provenance and the old supplier placeholder.
    await env.DB.prepare(`UPDATE quotes SET approved_quote_json = json_remove(approved_quote_json, '$.bambuStudioReviewed'),
      acceptance_snapshot_json = json_set(acceptance_snapshot_json, '$.contactEmail', 'quotes@example.invalid') WHERE id = ?1`)
      .bind(order.quoteId).run();
    const prior = await env.DB.prepare('SELECT acceptance_snapshot_json FROM quotes WHERE id = ?1')
      .bind(order.quoteId).first<{ acceptance_snapshot_json: string }>();
    const tracked = await app.request(`https://test.cv3dp.local/api/public/quotes/${order.trackingToken}`, {}, env);
    expect(await tracked.json()).toMatchObject({
      status: 'awaiting_deposit',
      approvedQuote: { bambuStudioReviewed: false },
      bcDisclosure: { contactEmail: DEFAULT_BUSINESS_SETTINGS.contactEmail },
      paymentHistory: [],
    });
    // The historical contract record stays untouched by the corrected customer display.
    expect(await env.DB.prepare('SELECT acceptance_snapshot_json FROM quotes WHERE id = ?1')
      .bind(order.quoteId).first()).toEqual(prior);
    expect(original?.acceptance_snapshot_json).not.toEqual(prior?.acceptance_snapshot_json);
  });

  it('prelaunch: migration corrects legacy public contact and policy without changing payment contact or custom policy', async () => {
    const app = createApp();
    const env = makeEnv();
    await loginAdmin(app, env);
    const old = {
      ...DEFAULT_BUSINESS_SETTINGS,
      contactEmail: 'quotes@example.invalid',
      interacEmail: 'payments@example.invalid',
      policies: [
        { slug: 'terms', title: 'Terms', content: 'A binding quote is issued only after we review and slice your model in Bambu Studio.' },
        { slug: 'deposits', title: 'Deposits', content: 'Special-order filament orders require 50% or the procurement cost (whichever is greater). Custom CAD design requires 50%, and rush orders require 100%.' },
        { slug: 'custom', title: 'Custom', content: 'Owner-specific text.' },
      ],
    };
    await env.DB.prepare('UPDATE business_settings SET settings_json = ?1 WHERE id = 1').bind(JSON.stringify(old)).run();
    const migration = readFileSync(new URL('../migrations/0013_prelaunch_contact_and_policies.sql', import.meta.url), 'utf8');
    await env.DB.exec(migration);
    await env.DB.exec(migration); // idempotent
    const config = await app.request('https://test.cv3dp.local/api/public/config', {}, env);
    const { business } = await config.json() as { business: typeof DEFAULT_BUSINESS_SETTINGS };
    expect(business.contactEmail).toBe(DEFAULT_BUSINESS_SETTINGS.contactEmail);
    expect(business.policies[0]!.content).toContain('do not offer custom 3D modelling or CAD design');
    expect(business.policies[1]!.content).toContain('Special-order filament orders require 50% or the procurement cost');
    expect(business.policies[1]!.content).not.toContain('Custom CAD design requires');
    expect(business.policies[2]).toEqual(old.policies[2]);
    const stored = await env.DB.prepare('SELECT settings_json FROM business_settings WHERE id = 1').first<{ settings_json: string }>();
    expect(JSON.parse(stored!.settings_json).interacEmail).toBe(old.interacEmail);
    await env.DB.prepare("UPDATE business_settings SET settings_json = json_set(settings_json, '$.contactEmail', 'other@example.com') WHERE id = 1").run();
    await env.DB.exec(migration);
    const custom = await app.request('https://test.cv3dp.local/api/public/config', {}, env);
    expect(await custom.json()).toMatchObject({ business: { contactEmail: 'other@example.com' } });
  });

  it('requires admin auth for all Stage 4 order, payment, and notification routes', async () => {
    const app = createApp();
    const env = makeEnv();
    for (const [method, path] of [
      ['GET', '/api/admin/orders'],
      ['GET', '/api/admin/orders/1'],
      ['POST', '/api/admin/orders/1/payments'],
      ['POST', '/api/admin/orders/1/transition'],
      ['POST', '/api/admin/orders/1/reserve-filament'],
      ['POST', '/api/admin/orders/1/notify'],
      ['GET', '/api/admin/payments'],
      ['GET', '/api/admin/notifications'],
      ['POST', '/api/admin/notifications/test'],
    ] as const) {
      const res = await app.request(`https://test.cv3dp.local${path}`, { method }, env);
      expect(res.status).toBe(401);
    }
  });

  it('enforces deposit/balance gates, auto-reserves & consumes spool filament atomically, guards private pickup address, and dispatches mocked Brevo + ntfy', async () => {
    const capturedCalls: Array<{ url: string; headers: Headers; body: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? init.body : '';
      capturedCalls.push({ url, headers, body });
      if (url.includes('api.brevo.com')) {
        return new Response(JSON.stringify({ messageId: '<brevo-test-id>' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('ntfy.sh')) {
        return new Response(JSON.stringify({ id: 'ntfy-test-id' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const app = createApp();
    const env = makeEnv({
      BREVO_API_KEY: 'test-brevo-key',
      BREVO_SENDER_EMAIL: 'studio@example.invalid',
      ADMIN_NOTIFICATION_EMAIL: 'owner@example.invalid',
      NTFY_SERVER_URL: 'https://ntfy.sh',
      NTFY_TOPIC: 'cv3dp-test-secret-topic',
    });

    const cookie = await loginAdmin(app, env);
    const { spoolId, quoteId, quoteNumber, trackingToken, secretAddress } =
      await setupSeededSpoolAndAcceptedOrder(app, env, cookie);

    // 1. Verify mocked Brevo + ntfy ran for quote submit/approve/accept, and NEVER leaked secretAddress
    const brevoBeforeReady = capturedCalls.filter((c) => c.url.includes('api.brevo.com'));
    const ntfyBeforeReady = capturedCalls.filter((c) => c.url.includes('ntfy.sh'));
    expect(brevoBeforeReady.length).toBeGreaterThanOrEqual(2);
    expect(ntfyBeforeReady.length).toBeGreaterThanOrEqual(2);
    for (const call of brevoBeforeReady) {
      expect(call.headers.get('api-key')).toBe('test-brevo-key');
      expect(call.body).not.toContain(secretAddress);
    }
    for (const call of ntfyBeforeReady) {
      expect(call.headers.get('Title')).toBeTruthy();
      expect(call.headers.get('Click')).toContain('https://test.cv3dp.local/admin/');
    }

    // 2. Customer tracking MUST NOT expose pickupDetails or secretAddress before ready_for_pickup
    const trackBefore = await app.request(
      `https://test.cv3dp.local/api/public/quotes/${trackingToken}`,
      {},
      env,
    );
    const trackBeforeText = await trackBefore.text();
    expect(trackBeforeText).not.toContain(secretAddress);
    expect((JSON.parse(trackBeforeText) as { pickupDetails: unknown }).pickupDetails).toBeNull();

    // 3. Hard deposit gate blocks both PATCH /quotes/:id and POST /orders/:id/transition
    const blockedPatch = await app.request(
      `https://test.cv3dp.local/api/admin/quotes/${quoteId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ status: 'deposit_received' }),
      },
      env,
    );
    expect(blockedPatch.status).toBe(409);
    expect(((await blockedPatch.json()) as { code: string }).code).toBe('DEPOSIT_REQUIRED');

    const blockedTrans = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/transition`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ toStatus: 'deposit_received' }),
      },
      env,
    );
    expect(blockedTrans.status).toBe(409);

    // 4. Partial deposit ($3.00 of $5.00) keeps awaiting_deposit
    const partialRes = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/payments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          entryType: 'partial_payment',
          method: 'interac_etransfer',
          amountCents: 300,
          referenceCode: 'PARTIAL-1',
          autoConfirmDeposit: true,
          autoReserveFilament: true,
        }),
      },
      env,
    );
    expect(partialRes.status).toBe(201);
    const partialJson = (await partialRes.json()) as {
      status: string;
      paymentSummary: { depositSatisfied: boolean; depositRemainingCents: number };
    };
    expect(partialJson.status).toBe('awaiting_deposit');
    expect(partialJson.paymentSummary.depositSatisfied).toBe(false);
    expect(partialJson.paymentSummary.depositRemainingCents).toBe(200);

    // 5. Completing deposit ($2.00) auto-confirms deposit_received AND auto-reserves 115 g atomically
    const depRes = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/payments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          entryType: 'deposit',
          method: 'interac_etransfer',
          amountCents: 200,
          referenceCode: 'DEP-2',
          autoConfirmDeposit: true,
          autoReserveFilament: true,
        }),
      },
      env,
    );
    expect(depRes.status).toBe(201);
    const depJson = (await depRes.json()) as {
      status: string;
      reservationResult: { reservedCount: number; totalReservedGrams: number };
    };
    expect(depJson.status).toBe('deposit_received');
    expect(depJson.reservationResult.reservedCount).toBe(1);
    expect(depJson.reservationResult.totalReservedGrams).toBe(115);

    const spoolAfterRes = await app.request(
      `https://test.cv3dp.local/api/admin/spools/${spoolId}`,
      { headers: { Cookie: cookie } },
      env,
    );
    const spoolResJson = (await spoolAfterRes.json()) as { spool: { remainingG: number; reservedG: number } };
    expect(spoolResJson.spool.remainingG).toBe(1000);
    expect(spoolResJson.spool.reservedG).toBe(115);

    // 6. Queue -> Printing (still no address leaked!) -> Print Failed (15 g waste) -> Reprinting -> Quality Inspection -> Ready for Pickup
    for (const st of ['ready_to_print', 'printing'] as const) {
      const r = await app.request(
        `https://test.cv3dp.local/api/admin/orders/${quoteId}/transition`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ toStatus: st }),
        },
        env,
      );
      expect(r.status).toBe(200);
    }

    const trackPrinting = await app.request(
      `https://test.cv3dp.local/api/public/quotes/${trackingToken}`,
      {},
      env,
    );
    expect(await trackPrinting.text()).not.toContain(secretAddress);

    // Privacy guard: manual pickup-address email must return 409 before ready_for_pickup
    const blockedPickupNotify = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/notify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ eventType: 'ready_for_pickup', force: true }),
      },
      env,
    );
    expect(blockedPickupNotify.status).toBe(409);
    expect(((await blockedPickupNotify.json()) as { code: string }).code).toBe('PICKUP_NOT_READY');

    const failRes = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/transition`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ toStatus: 'print_failed', wastedGrams: 15, note: 'First layer warp' }),
      },
      env,
    );
    expect(failRes.status).toBe(200);

    for (const st of ['reprinting', 'quality_inspection'] as const) {
      const r = await app.request(
        `https://test.cv3dp.local/api/admin/orders/${quoteId}/transition`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ toStatus: st }),
        },
        env,
      );
      expect(r.status).toBe(200);
    }

    const readyRes = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/transition`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          toStatus: 'ready_for_pickup',
          consumeReservations: true,
          pickupNotes: 'Side gate unlocked.',
          notifyCustomer: true,
        }),
      },
      env,
    );
    expect(readyRes.status).toBe(200);
    const readyJson = (await readyRes.json()) as { notificationStatus: string; pickupDeadlineAt: string };
    expect(readyJson.notificationStatus).toBe('sent');
    expect(readyJson.pickupDeadlineAt).toBeTruthy();

    // Verify spool trigger released reserved_g to 0 and deducted 15 (waste) + 100 (print) = 885 g remaining
    const spoolAfterReady = await app.request(
      `https://test.cv3dp.local/api/admin/spools/${spoolId}`,
      { headers: { Cookie: cookie } },
      env,
    );
    const spoolReadyJson = (await spoolAfterReady.json()) as { spool: { remainingG: number; reservedG: number } };
    expect(spoolReadyJson.spool.reservedG).toBe(0);
    expect(spoolReadyJson.spool.remainingG).toBe(885);

    // 7. Customer tracking NOW reveals pickupDetails with secretAddress
    const trackReady = await app.request(
      `https://test.cv3dp.local/api/public/quotes/${trackingToken}`,
      {},
      env,
    );
    const trackReadyJson = (await trackReady.json()) as {
      pickupDetails: { address: string; balanceDueCents: number; pickupNotes: string } | null;
      customerTimeline: Array<{ label: string }>;
    };
    expect(trackReadyJson.pickupDetails).not.toBeNull();
    expect(trackReadyJson.pickupDetails!.address).toBe(secretAddress);
    expect(trackReadyJson.pickupDetails!.balanceDueCents).toBe(1500);
    expect(trackReadyJson.pickupDetails!.pickupNotes).toBe('Side gate unlocked.');
    expect(trackReadyJson.customerTimeline.length).toBeGreaterThanOrEqual(4);

    // 8. Customer requests preferred pickup window
    const pickupReq = await app.request(
      `https://test.cv3dp.local/api/public/quotes/${trackingToken}/pickup-request`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredWindow: 'Saturday 2:00 PM', note: 'Will bring cash' }),
      },
      env,
    );
    expect(pickupReq.status).toBe(200);

    // 9. Completion blocked while $15.00 balance remains unpaid
    const blockedComplete = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/transition`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ toStatus: 'completed' }),
      },
      env,
    );
    expect(blockedComplete.status).toBe(409);
    expect(((await blockedComplete.json()) as { code: string }).code).toBe('OUTSTANDING_BALANCE');

    // 10. Record final balance ($15.00) -> complete succeeds -> pickup address hidden again!
    const finalPay = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/payments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          entryType: 'final_balance',
          method: 'cash_pickup',
          amountCents: 1500,
        }),
      },
      env,
    );
    expect(finalPay.status).toBe(201);

    const completeRes = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/transition`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ toStatus: 'completed', notifyCustomer: true }),
      },
      env,
    );
    expect(completeRes.status).toBe(200);

    const trackDone = await app.request(
      `https://test.cv3dp.local/api/public/quotes/${trackingToken}`,
      {},
      env,
    );
    const trackDoneText = await trackDone.text();
    expect(trackDoneText).not.toContain(secretAddress);
    expect((JSON.parse(trackDoneText) as { pickupDetails: unknown }).pickupDetails).toBeNull();

    // 11. Dedupe cooldown suppresses repeated deposit_confirmed emails (force: false)
    const dedupeRes = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/notify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ eventType: 'deposit_confirmed', force: false }),
      },
      env,
    );
    expect(dedupeRes.status).toBe(200);
    expect(((await dedupeRes.json()) as { status: string }).status).toBe('skipped_deduped');

    // Verify notification log records the quoteNumber
    const logsRes = await app.request(
      'https://test.cv3dp.local/api/admin/notifications',
      { headers: { Cookie: cookie } },
      env,
    );
    const logsJson = (await logsRes.json()) as {
      providers: { brevoConfigured: boolean; ntfyConfigured: boolean; brevoSentToday: number };
      logs: Array<{ quoteNumber: string | null; status: string }>;
    };
    expect(logsJson.providers.brevoConfigured).toBe(true);
    expect(logsJson.providers.ntfyConfigured).toBe(true);
    expect(logsJson.providers.brevoSentToday).toBeGreaterThanOrEqual(4);
    expect(logsJson.logs.some((l) => l.quoteNumber === quoteNumber && l.status === 'skipped_deduped')).toBe(true);
  });

  it('logs skipped_unconfigured cleanly when secrets are absent, blocks over-refunds, and releases spool holds on full refund', async () => {
    const app = createApp();
    const env = makeEnv(); // NO Brevo or ntfy secrets
    const cookie = await loginAdmin(app, env);
    const { spoolId, quoteId } = await setupSeededSpoolAndAcceptedOrder(app, env, cookie, 'Matte Teal');

    // Unconfigured notification logs cleanly instead of failing
    const notifRes = await app.request(
      'https://test.cv3dp.local/api/admin/notifications',
      { headers: { Cookie: cookie } },
      env,
    );
    const notifJson = (await notifRes.json()) as {
      providers: { brevoConfigured: boolean; ntfyConfigured: boolean };
      logs: Array<{ status: string }>;
    };
    expect(notifJson.providers.brevoConfigured).toBe(false);
    expect(notifJson.providers.ntfyConfigured).toBe(false);
    expect(notifJson.logs.some((l) => l.status === 'skipped_unconfigured')).toBe(true);

    // Record deposit ($5.00) -> auto-reserves 115 g
    const dep = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/payments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          entryType: 'deposit',
          method: 'interac_etransfer',
          amountCents: 500,
          autoConfirmDeposit: true,
          autoReserveFilament: true,
        }),
      },
      env,
    );
    expect(dep.status).toBe(201);

    // Over-refund rejected (409 REFUND_EXCEEDS_PAID)
    const overRefund = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/payments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          entryType: 'refund',
          method: 'interac_etransfer',
          amountCents: 600,
          markRefunded: true,
        }),
      },
      env,
    );
    expect(overRefund.status).toBe(409);
    expect(((await overRefund.json()) as { code: string }).code).toBe('REFUND_EXCEEDS_PAID');

    // Full refund ($5.00) transitions to refunded AND releases reservation (reserved_g back to 0)
    const refund = await app.request(
      `https://test.cv3dp.local/api/admin/orders/${quoteId}/payments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          entryType: 'refund',
          method: 'interac_etransfer',
          amountCents: 500,
          markRefunded: true,
        }),
      },
      env,
    );
    expect(refund.status).toBe(201);
    expect(((await refund.json()) as { status: string }).status).toBe('refunded');

    const spoolRes = await app.request(
      `https://test.cv3dp.local/api/admin/spools/${spoolId}`,
      { headers: { Cookie: cookie } },
      env,
    );
    const spoolAfter = (await spoolRes.json()) as { spool: { remainingG: number; reservedG: number } };
    expect(spoolAfter.spool.reservedG).toBe(0);
    expect(spoolAfter.spool.remainingG).toBe(1000);
  });
});
