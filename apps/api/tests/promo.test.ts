import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function createTestEnv(): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    ADMIN_BOOTSTRAP_EMAIL: 'admin@cv3dp.local',
    ADMIN_BOOTSTRAP_PASSWORD: 'TestAdminPassword123!',
    SESSION_SECRET: 'test-session-secret-with-at-least-32-chars!!',
    TURNSTILE_BYPASS_LOCAL: 'true',
  };
}

async function loginAdmin(app: ReturnType<typeof createApp>, env: Env): Promise<string> {
  const res = await app.fetch(
    new Request('http://localhost/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@cv3dp.local',
        password: 'TestAdminPassword123!',
      }),
    }),
    env,
  );
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie') ?? '';
  const match = /cv3dp_admin_session=([^;]+)/.exec(cookie);
  expect(match?.[1]).toBeTruthy();
  return `cv3dp_admin_session=${match![1]}`;
}

describe('Promo codes & custom quote discounts API', () => {
  it('reserves a final use once and refuses stale or ambiguous pricing', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);
    const post = (path: string, data: unknown) => app.request('http://localhost/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(data),
    }, env);
    const quote = {
      customerName: 'Test Job', customerEmail: 'sample@example.invalid',
      modelDescription: 'Small bracket', materials: [{ materialCode: 'PLA_BASIC' }],
      knownGrams: 100, knownPrintMinutes: 240, quantity: 1,
      ipRightsConfirmed: true, policyAccepted: true,
    };
    const promo = { code: 'LIMIT20', discountType: 'percent', discountPercent: 20, maxUses: 1 };
    expect((await post('admin/promo-codes', promo)).status).toBe(201);
    const replies = await Promise.all([1, 2].map(n => post('public/quotes', {
      ...quote, customerEmail: 'job' + n + '@example.invalid', promoCode: promo.code,
    })));
    expect(replies.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM quotes').first()).toEqual({ n: 1 });
    expect(await env.DB.prepare('SELECT times_used FROM promo_codes').first()).toEqual({ times_used: 1 });
    const materials = [...quote.materials, { materialCode: 'TPU' }];
    for (const rows of [materials, [...materials].reverse()]) {
      const result = await post('public/quotes', { ...quote, materials: rows });
      expect(result.status).toBe(201);
      expect(await result.json()).toMatchObject({ estimate: null });
    }
    const plate = { printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] };
    const stale = await post('public/quotes', { ...quote, quantity: 3, estimateInput: { plates: [plate] } });
    expect(stale.status).toBe(409);
    const correct = await post('public/quotes', { ...quote, quantity: 3, estimateInput: {
      plates: [{ ...plate, copies: 3, quantitiesAlreadyMultiplied: true }],
    } });
    expect(await correct.json()).toMatchObject({ estimate: { totalFilamentGrams: 100, grandTotalCents: 2000 } });
  });

  it('supports admin promo CRUD, public validation, server-side estimate/quote pricing, usage limits, and workbench overrides', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    // 1. Create a Friends & Family near-cost promo code (25% material => $3/100g PLA, $0/hr machine)
    const createFriendsRes = await app.fetch(
      new Request('http://localhost/api/admin/promo-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          code: 'friends',
          description: 'Friends & Family special rate',
          discountType: 'friends_cost',
          friendsMaterialPercent: 25,
          friendsMachineHourCents: 0,
          friendsWaiveMinimum: true,
          maxUses: 1,
        }),
      }),
      env,
    );
    expect(createFriendsRes.status).toBe(201);
    const createdFriends = (await createFriendsRes.json()) as {
      item: { id: number; code: string; discountType: string; isActive: boolean };
    };
    expect(createdFriends.item.code).toBe('FRIENDS');
    expect(createdFriends.item.discountType).toBe('friends_cost');

    // 2. Create a 20% off promo code
    const createPctRes = await app.fetch(
      new Request('http://localhost/api/admin/promo-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          code: 'LOCAL20',
          discountType: 'percent',
          discountPercent: 20,
        }),
      }),
      env,
    );
    expect(createPctRes.status).toBe(201);

    // 3. Public validate succeeds for FRIENDS (case-insensitive) and rejects unknown code
    const valOk = await app.fetch(
      new Request('http://localhost/api/public/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'friends' }),
      }),
      env,
    );
    expect(valOk.status).toBe(200);
    const valOkJson = (await valOk.json()) as { valid: boolean; code: string; summary: string };
    expect(valOkJson.valid).toBe(true);
    expect(valOkJson.code).toBe('FRIENDS');

    const valBad = await app.fetch(
      new Request('http://localhost/api/public/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'NOPE999' }),
      }),
      env,
    );
    expect(valBad.status).toBe(404);

    // 4. Public /estimate applies FRIENDS server-side ($3.00 for 100g PLA + 4h) and ignores tampered client discountPercent
    const estRes = await app.fetch(
      new Request('http://localhost/api/public/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plates: [{ copies: 1, printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
          promoCode: 'FRIENDS',
          discountPercent: 99,
          discountFixedCents: 99999,
        }),
      }),
      env,
    );
    expect(estRes.status).toBe(200);
    const estJson = (await estRes.json()) as {
      estimate: { promoCode?: string; grandTotalCents: number; discountCents: number };
      appliedPromo: { code: string } | null;
    };
    expect(estJson.appliedPromo?.code).toBe('FRIENDS');
    expect(estJson.estimate.promoCode).toBe('FRIENDS');
    expect(estJson.estimate.grandTotalCents).toBe(300);
    expect(estJson.estimate.discountCents).toBe(1700);

    // 5. Submit a quote with FRIENDS -> saves promo_code & increments times_used to 1
    const submitRes = await app.fetch(
      new Request('http://localhost/api/public/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Sam Friend',
          customerEmail: 'sam@example.com',
          externalModelUrl: 'https://makerworld.com/en/models/12345',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Black' }],
          quantity: 1,
          knownGrams: 100,
          knownPrintMinutes: 240,
          promoCode: 'FRIENDS',
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      }),
      env,
    );
    expect(submitRes.status).toBe(201);
    const submitJson = (await submitRes.json()) as {
      estimate: { promoCode?: string; grandTotalCents: number };
    };
    expect(submitJson.estimate.promoCode).toBe('FRIENDS');
    expect(submitJson.estimate.grandTotalCents).toBe(300);

    // 6. Because maxUses was 1, FRIENDS is now rejected on public validation
    const valExhausted = await app.fetch(
      new Request('http://localhost/api/public/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'FRIENDS' }),
      }),
      env,
    );
    expect(valExhausted.status).toBe(404);

    // 7. Admin workbench can swap promo to LOCAL20 AND apply custom $1.00 discount on approve
    const listQuotesRes = await app.fetch(
      new Request('http://localhost/api/admin/quotes', { headers: { Cookie: cookie } }),
      env,
    );
    const quotesList = (await listQuotesRes.json()) as { quotes: Array<{ id: number }> };
    const quoteId = quotesList.quotes[0]!.id;

    const approveRes = await app.fetch(
      new Request(`http://localhost/api/admin/quotes/${quoteId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          input: {
            plates: [{ copies: 1, printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
            discountPercent: 0,
            discountFixedCents: 100,
          },
          promoCode: 'LOCAL20',
        }),
      }),
      env,
    );
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as {
      approvedQuote: { promoCode?: string; discountCents: number; grandTotalCents: number };
    };
    expect(approveJson.approvedQuote.promoCode).toBe('LOCAL20');
    expect(approveJson.approvedQuote.discountCents).toBe(500); // $4 (20% of $20) + $1 fixed
    expect(approveJson.approvedQuote.grandTotalCents).toBe(1500);
  });
});
