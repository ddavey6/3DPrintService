import { describe, expect, it } from 'vitest';
import { DEFAULT_PRICING_RULES } from '@cv3dp/core';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function createTestEnv(overrides?: Partial<Env>): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    PUBLIC_BASE_URL: 'http://127.0.0.1:8787',
    TURNSTILE_BYPASS_LOCAL: 'true',
    SESSION_SECRET: 'test-session-secret-0123456789',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@test.local',
    ADMIN_BOOTSTRAP_PASSWORD: 'StrongLocalTestPassword!123',
    ...overrides,
  };
}

function extractCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0] ?? '';
}

describe('CV3DP Worker API — Stage 1 integration & security tests', () => {
  it('returns health status and security headers', async () => {
    const app = createApp();
    const env = createTestEnv();
    const res = await app.request('http://127.0.0.1:8787/api/health', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    const json = (await res.json()) as { ok: boolean };
    expect(json.ok).toBe(true);
  });

  it('scrubs private pickup address and e-Transfer email from /api/public/config', async () => {
    const app = createApp();
    const env = createTestEnv();
    const res = await app.request('http://127.0.0.1:8787/api/public/config', {}, env);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      business: Record<string, unknown>;
      pricing: { versionNumber: number; rules: { materials: unknown[] } };
      printers: Array<{ code: string }>;
    };
    expect(json.business.businessName).toBe('Comox Valley 3D Printing');
    expect(json.business.privatePickupAddress).toBeUndefined();
    expect(json.business.interacEmail).toBeUndefined();
    expect(json.pricing.versionNumber).toBe(1);
    expect(json.pricing.rules.materials).toHaveLength(12);
    expect(json.printers.map((p) => p.code)).toEqual(['X2D', 'A1_MINI']);
  });

  it('computes authoritative non-binding estimate server-side even if client requests confirmed_order', async () => {
    const app = createApp();
    const env = createTestEnv();
    const res = await app.request(
      'http://127.0.0.1:8787/api/public/estimate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plates: [{ printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
          classification: 'confirmed_order',
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      estimate: { grandTotalCents: number; depositCents: number; isBindingQuote: boolean; classification: string };
    };
    expect(data.estimate.grandTotalCents).toBe(2000);
    expect(data.estimate.depositCents).toBe(500);
    expect(data.estimate.classification).toBe('instant_estimate');
    expect(data.estimate.isBindingQuote).toBe(false);
  });

  it('rejects quote submission without IP rights, unsafe URL, or missing Turnstile when non-local', async () => {
    const app = createApp();
    const env = createTestEnv();

    const noIp = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Alex Tester',
          customerEmail: 'alex@example.com',
          externalModelUrl: 'https://makerworld.com/en/models/123',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Black' }],
          ipRightsConfirmed: false,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(noIp.status).toBe(400);

    const ssrfUrl = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Alex Tester',
          customerEmail: 'alex@example.com',
          externalModelUrl: 'https://192.168.1.50/secret',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Black' }],
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(ssrfUrl.status).toBe(400);

    const prodEnv = createTestEnv({ ENVIRONMENT: 'production', TURNSTILE_BYPASS_LOCAL: 'true' });
    const noTurnstile = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Alex Tester',
          customerEmail: 'alex@example.com',
          externalModelUrl: 'https://makerworld.com/en/models/123',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Black' }],
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      prodEnv,
    );
    expect(noTurnstile.status).toBe(400);
  });

  it('creates quote, protects private fields on tracking lookup, enforces admin auth & immutable pricing versions', async () => {
    const app = createApp();
    const env = createTestEnv();

    // 1. Public quote creation
    const submitRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Jamie Comox',
          customerEmail: 'jamie@example.com',
          customerPhone: '250-555-0100',
          externalModelUrl: 'https://makerworld.com/en/models/424242-cable-holder',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Matte Black' }],
          quantity: 1,
          knownGrams: 100,
          knownPrintMinutes: 240,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(submitRes.status).toBe(201);
    const created = (await submitRes.json()) as {
      quoteNumber: string;
      trackingToken: string;
      pricingVersionNumber: number;
      estimate: { grandTotalCents: number };
    };
    expect(created.quoteNumber).toMatch(/^CV-\d{4}-0001$/);
    expect(created.pricingVersionNumber).toBe(1);
    expect(created.estimate.grandTotalCents).toBe(2000);

    // 2. Public tracking lookup
    const trackRes = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${created.trackingToken}`,
      {},
      env,
    );
    expect(trackRes.status).toBe(200);
    const tracked = (await trackRes.json()) as Record<string, unknown>;
    expect(tracked.quoteNumber).toBe(created.quoteNumber);
    expect(tracked.customerEmailMasked).toBe('ja***@example.com');
    expect(tracked.customerEmail).toBeUndefined();
    expect(tracked.customerPhone).toBeUndefined();
    expect(tracked.adminNotes).toBeUndefined();

    // 3. Invalid tracking token returns 404
    const badTrack = await app.request(
      'http://127.0.0.1:8787/api/public/quotes/this-token-does-not-exist-1234567890',
      {},
      env,
    );
    expect(badTrack.status).toBe(404);

    // 4. Admin routes reject unauthenticated access
    const unauth = await app.request('http://127.0.0.1:8787/api/admin/dashboard', {}, env);
    expect(unauth.status).toBe(401);

    // 5. Cross-origin admin POST rejected with 403
    const csrf = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example.com',
        },
        body: JSON.stringify({ email: 'owner@test.local', password: 'StrongLocalTestPassword!123' }),
      },
      env,
    );
    expect(csrf.status).toBe(403);

    // 6. Wrong password rejected
    const badLogin = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@test.local', password: 'wrong' }),
      },
      env,
    );
    expect(badLogin.status).toBe(401);

    // 7. Valid login succeeds and sets HttpOnly cookie
    const loginRes = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@test.local', password: 'StrongLocalTestPassword!123' }),
      },
      env,
    );
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get('set-cookie')).toContain('HttpOnly');
    const cookie = extractCookie(loginRes);

    // 8. Admin updates quote notes & rejects illegal state jump to 'printing'
    const badJump = await app.request(
      'http://127.0.0.1:8787/api/admin/quotes/1',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ status: 'printing' }),
      },
      env,
    );
    expect(badJump.status).toBe(409);

    const goodUpdate = await app.request(
      'http://127.0.0.1:8787/api/admin/quotes/1',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ status: 'awaiting_review', adminNotes: 'Slice on X2D first' }),
      },
      env,
    );
    expect(goodUpdate.status).toBe(200);

    // 9. Admin creates pricing v2 (doubling PLA Basic rate to $24/100g)
    const v2Rules = {
      ...DEFAULT_PRICING_RULES,
      materials: DEFAULT_PRICING_RULES.materials.map((m) =>
        m.code === 'PLA_BASIC' ? { ...m, ratePer100gCents: 2400 } : m,
      ),
    };
    const pricingRes = await app.request(
      'http://127.0.0.1:8787/api/admin/pricing',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ rules: v2Rules, notes: 'Test v2 rate bump' }),
      },
      env,
    );
    expect(pricingRes.status).toBe(201);
    const v2Json = (await pricingRes.json()) as { active: { versionNumber: number } };
    expect(v2Json.active.versionNumber).toBe(2);

    // 10. Verify original quote snapshot stayed immutable on v1 ($12/100g -> $20.00)!
    const quoteDetailRes = await app.request(
      'http://127.0.0.1:8787/api/admin/quotes/1',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(quoteDetailRes.status).toBe(200);
    const detail = (await quoteDetailRes.json()) as {
      quote: {
        pricingVersionNumber: number;
        pricingSnapshot: { materials: Array<{ code: string; ratePer100gCents: number }> };
        estimate: { grandTotalCents: number };
        adminNotes: string;
      };
    };
    expect(detail.quote.pricingVersionNumber).toBe(1);
    expect(detail.quote.pricingSnapshot.materials.find((m) => m.code === 'PLA_BASIC')?.ratePer100gCents).toBe(1200);
    expect(detail.quote.estimate.grandTotalCents).toBe(2000);
    expect(detail.quote.adminNotes).toBe('Slice on X2D first');

    // 11. Audit logs recorded login, failure, quote update, and pricing v2
    const logsRes = await app.request(
      'http://127.0.0.1:8787/api/admin/audit-logs',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(logsRes.status).toBe(200);
    const logs = (await logsRes.json()) as { logs: Array<{ action: string }> };
    const actions = logs.logs.map((l) => l.action);
    expect(actions).toContain('admin_login_failed');
    expect(actions).toContain('admin_login_success');
    expect(actions).toContain('quote_updated');
    expect(actions).toContain('pricing_version_created');
  });

  it('enforces rate limit (429) on repeated failed admin logins', async () => {
    const app = createApp();
    const env = createTestEnv();
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const res = await app.request(
        'http://127.0.0.1:8787/api/admin/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.99' },
          body: JSON.stringify({ email: 'owner@test.local', password: 'wrong' }),
        },
        env,
      );
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
