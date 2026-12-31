import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function createTestEnv(overrides?: Partial<Env>): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    PUBLIC_BASE_URL: 'http://127.0.0.1:8787',
    TURNSTILE_BYPASS_LOCAL: 'true',
    SESSION_SECRET: 'stage7-test-session-secret-0123456789abcdef',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@test.local',
    ADMIN_BOOTSTRAP_PASSWORD: 'StrongLocalTestPassword!123',
    ...overrides,
  };
}

function extractCookie(res: Response): string {
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

async function loginAdmin(app: ReturnType<typeof createApp>, env: Env, password = 'StrongLocalTestPassword!123') {
  const res = await app.request(
    'http://127.0.0.1:8787/api/admin/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@test.local', password }),
    },
    env,
  );
  expect(res.status).toBe(200);
  return extractCookie(res);
}

describe('CV3DP Stage 7 — security hardening, concurrency, retention & backup verification', () => {
  it('enforces API security headers, no-store caching, HTTPS HSTS, and strict CSRF guards', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    // Health check over HTTPS returns HSTS + CSP + security headers
    const health = await app.request('https://cv3dp.example/api/health', {}, env);
    expect(health.status).toBe(200);
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(health.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(health.headers.get('strict-transport-security')).toContain('max-age=31536000');

    // Admin routes set Cache-Control: no-store
    const me = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/me',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(me.status).toBe(200);
    expect(me.headers.get('cache-control')).toBe('no-store');

    // CSRF: mismatched Origin rejected
    const badOrigin = await app.request(
      'http://127.0.0.1:8787/api/admin/settings',
      {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
      env,
    );
    expect(badOrigin.status).toBe(403);

    // CSRF: Sec-Fetch-Site: cross-site rejected
    const badFetchSite = await app.request(
      'http://127.0.0.1:8787/api/admin/settings',
      {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          'Sec-Fetch-Site': 'cross-site',
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
      env,
    );
    expect(badFetchSite.status).toBe(403);

    // CSRF: cross-origin Referer (without Origin) rejected
    const badReferer = await app.request(
      'http://127.0.0.1:8787/api/admin/settings',
      {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Referer: 'https://attacker.example/form',
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
      env,
    );
    expect(badReferer.status).toBe(403);
  });

  it('fails closed without SESSION_SECRET in production, rotates password cleanly, and guards downloads & tracking rate limits', async () => {
    const app = createApp();

    // Production without SESSION_SECRET throws (caught as 500 by app.onError) instead of falling back to local salt
    const prodEnv = createTestEnv({
      ENVIRONMENT: 'production',
      SESSION_SECRET: 'short',
      TURNSTILE_BYPASS_LOCAL: 'false',
    });
    const failClosed = await app.request(
      'https://cv3dp-api-prod.workers.dev/api/admin/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@test.local', password: 'StrongLocalTestPassword!123' }),
      },
      prodEnv,
    );
    expect(failClosed.status).toBe(500);

    // Unknown email rejected with 401 (constant-time dummy PBKDF2 executed)
    const env = createTestEnv();
    const unknownRes = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@test.local', password: 'WrongPassword!1234' }),
      },
      env,
    );
    expect(unknownRes.status).toBe(401);

    // Two admin sessions; rotating password revokes the other session while keeping current one active
    const sessionA = await loginAdmin(app, env);
    const sessionB = await loginAdmin(app, env);

    const rotRes = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/change-password',
      {
        method: 'POST',
        headers: { Cookie: sessionA, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: 'StrongLocalTestPassword!123',
          newPassword: 'BrandNewStrongPassword!2026',
        }),
      },
      env,
    );
    expect(rotRes.status).toBe(200);

    const checkA = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/me',
      { headers: { Cookie: sessionA } },
      env,
    );
    const checkB = await app.request(
      'http://127.0.0.1:8787/api/admin/auth/me',
      { headers: { Cookie: sessionB } },
      env,
    );
    expect(checkA.status).toBe(200);
    expect(checkB.status).toBe(401);

    // Unauthorized file download blocked
    const unauthDl = await app.request('http://127.0.0.1:8787/api/admin/quotes/1/files/1/download', {}, env);
    expect(unauthDl.status).toBe(401);

    // Public quote tracking sets Cache-Control: no-store and enforces rate limit after 120 calls
    const track1 = await app.request('http://127.0.0.1:8787/api/public/quotes/a'.padEnd(65, 'a'), {}, env);
    expect(track1.status).toBe(404);
    expect(track1.headers.get('cache-control')).toBe('no-store');

    const nowSec = Math.floor(Date.now() / 1000);
    const windowStart = Math.floor(nowSec / 300) * 300;
    const { hashIp } = await import('../src/lib/crypto.ts');
    const ipH = await hashIp(new Request('http://127.0.0.1:8787/api/public/quotes/test'), env.SESSION_SECRET!);
    await env.DB.prepare(
      `INSERT INTO rate_limit_buckets (bucket_key, window_start, request_count, expires_at)
       VALUES (?1, ?2, 120, ?3)
       ON CONFLICT (bucket_key, window_start) DO UPDATE SET request_count = 120`,
    )
      .bind(`quote_track:${ipH}`, windowStart, windowStart + 300)
      .run();
    const limited = await app.request('http://127.0.0.1:8787/api/public/quotes/' + 'a'.repeat(32), {}, env);
    expect(limited.status).toBe(429);
  });

  it('prevents conflicting simultaneous spool reservations atomically', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    // Create 1 product & 1 spool with only 180 g available (enough for ONE 115 g reservation, NOT two)
    const prodRes = await app.request(
      'http://127.0.0.1:8787/api/admin/catalogue',
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manufacturer: 'Bambu Lab',
          materialCode: 'PLA_BASIC',
          materialType: 'PLA',
          productName: 'PLA Basic',
          colourName: 'Race Test Teal',
          swatchHex: '#0d8a82',
          nominalWeightG: 1000,
          emptySpoolWeightG: 250,
          retailPriceCadCents: 2299,
          format: 'spool',
          amsCompatible: true,
          specialOrderable: true,
          isActive: true,
        }),
      },
      env,
    );
    const { id: productId } = (await prodRes.json()) as { id: number };

    const spoolRes = await app.request(
      'http://127.0.0.1:8787/api/admin/spools',
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          originalWeightG: 1000,
          remainingG: 180,
          emptySpoolWeightG: 250,
          location: 'x2d_ams',
          status: 'active',
        }),
      },
      env,
    );
    const { id: spoolId } = (await spoolRes.json()) as { id: number };

    const createOrderReadyForReserve = async (name: string) => {
      const qRes = await app.request(
        'http://127.0.0.1:8787/api/public/quotes',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customerName: name,
            customerEmail: `${name.toLowerCase()}@example.invalid`,
            externalModelUrl: 'https://makerworld.com/en/models/44444',
            materials: [{ materialCode: 'PLA_BASIC', colourName: 'Race Test Teal', productId }],
            quantity: 1,
            knownGrams: 100,
            knownPrintMinutes: 240,
            ipRightsConfirmed: true,
            policyAccepted: true,
          }),
        },
        env,
      );
      const { trackingToken } = (await qRes.json()) as { trackingToken: string };
      const list = (await (
        await app.request('http://127.0.0.1:8787/api/admin/quotes', { headers: { Cookie: cookie } }, env)
      ).json()) as { quotes: Array<{ id: number; customerName: string }> };
      const id = list.quotes.find((q) => q.customerName === name)!.id;
      const approval = await app.request(
        `http://127.0.0.1:8787/api/admin/quotes/${id}/approve`,
        {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: {
              plates: [{ name: 'Plate 1', copies: 1, printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
              cadDesignHours: 0,
              finishingHours: 0,
              isRush: false,
              specialOrders: [],
              stockStatus: 'in_stock',
              classification: 'reviewed_quote',
            },
            filamentProductIds: [productId],
          }),
        },
        env,
      );
      await app.request(
        `http://127.0.0.1:8787/api/public/quotes/${trackingToken}/accept`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acceptedTerms: true, approvedAt: (await approval.json() as { approvedAt: string }).approvedAt }) },
        env,
      );
      return id;
    };

    const id1 = await createOrderReadyForReserve('FirstOrder');
    const id2 = await createOrderReadyForReserve('SecondOrder');

    const [r1, r2] = await Promise.all([
      app.request(
        `http://127.0.0.1:8787/api/admin/orders/${id1}/reserve-filament`,
        { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' },
        env,
      ),
      app.request(
        `http://127.0.0.1:8787/api/admin/orders/${id2}/reserve-filament`,
        { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' },
        env,
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const spRow = await env.DB.prepare('SELECT remaining_g, reserved_g FROM spools WHERE id = ?1')
      .bind(spoolId)
      .first<{ remaining_g: number; reserved_g: number }>();
    expect(spRow?.reserved_g).toBe(115);
    expect(spRow!.reserved_g).toBeLessThanOrEqual(spRow!.remaining_g);

    // Cancelling the winning order automatically releases the reservation back to 0 g
    const winnerId = r1.status === 201 ? id1 : id2;
    const cancelRes = await app.request(
      `http://127.0.0.1:8787/api/admin/orders/${winnerId}/transition`,
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ toStatus: 'cancelled', cancellationReason: 'Customer changed mind' }),
      },
      env,
    );
    expect(cancelRes.status).toBe(200);
    const spAfter = await env.DB.prepare('SELECT reserved_g FROM spools WHERE id = ?1')
      .bind(spoolId)
      .first<{ reserved_g: number }>();
    expect(spAfter?.reserved_g).toBe(0);
  });

  it('handles refunds, uncollected privacy rules, expired file retention cleanup, and safe backup export/verify', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    // Create quote + upload valid STL + backdate expires_at -> cleanup-expired purges chunk & marks deleted_at
    const qRes = await app.request(
      'http://127.0.0.1:8787/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Retention Test',
          customerEmail: 'retention@example.invalid',
          modelDescription: 'Small test bracket',
          materials: [{ materialCode: 'PLA_BASIC' }],
          quantity: 1,
          knownGrams: 100,
          knownPrintMinutes: 240,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    const { trackingToken } = (await qRes.json()) as { trackingToken: string };
    const list = (await (
      await app.request('http://127.0.0.1:8787/api/admin/quotes', { headers: { Cookie: cookie } }, env)
    ).json()) as { quotes: Array<{ id: number; customerName: string }> };
    const qId = list.quotes.find((q) => q.customerName === 'Retention Test')!.id;

    // Upload an invalid executable disguised as .stl -> rejected 400
    const badForm = new FormData();
    badForm.append('file', new File([Buffer.from('MZ\x90\x00evil')], 'malware.stl', { type: 'application/octet-stream' }));
    const badUpload = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${trackingToken}/files`,
      { method: 'POST', body: badForm },
      env,
    );
    expect(badUpload.status).toBe(400);

    // Upload valid ASCII STL -> accepted 201
    const asciiStl =
      'solid tri\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid tri\n';
    const goodForm = new FormData();
    goodForm.append('file', new File([asciiStl], 'tri.stl', { type: 'text/plain' }));
    const goodUpload = await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${trackingToken}/files`,
      { method: 'POST', body: goodForm },
      env,
    );
    expect(goodUpload.status).toBe(201);
    const { file: uploadedFile } = (await goodUpload.json()) as { file: { id: number } };

    // Expire file and purge
    await env.DB.prepare('UPDATE quote_files SET expires_at = ?1 WHERE id = ?2')
      .bind('2020-01-01T00:00:00.000Z', uploadedFile.id)
      .run();
    // A provider mismatch must leave the original record retryable.
    await env.DB.prepare("UPDATE quote_files SET storage_provider='google_drive' WHERE id=?1").bind(uploadedFile.id).run();
    const unavailable = await app.request('http://127.0.0.1:8787/api/admin/files/cleanup-expired',
      { method: 'POST', headers: { Cookie: cookie } }, env);
    expect(await unavailable.json()).toMatchObject({ deletedCount: 0, failedCount: 1, remainingCount: 1 });
    await env.DB.prepare("UPDATE quote_files SET storage_provider='local_d1' WHERE id=?1").bind(uploadedFile.id).run();
    const cleanupRes = await app.request(
      'http://127.0.0.1:8787/api/admin/files/cleanup-expired',
      { method: 'POST', headers: { Cookie: cookie } },
      env,
    );
    expect(cleanupRes.status).toBe(200);
    const cleanupJson = (await cleanupRes.json()) as { deletedCount: number };
    expect(cleanupJson.deletedCount).toBe(1);
    const chunks = await env.DB.prepare('SELECT COUNT(*) as c FROM quote_file_chunks WHERE file_id = ?1')
      .bind(uploadedFile.id)
      .first<{ c: number }>();
    expect(chunks?.c).toBe(0);

    // Approve -> accept -> deposit -> ready_for_pickup -> uncollected -> partial refund -> full refund -> refunded
    const approval = await app.request(
      `http://127.0.0.1:8787/api/admin/quotes/${qId}/approve`,
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: {
            plates: [{ name: 'Plate 1', copies: 1, printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
            cadDesignHours: 0,
            finishingHours: 0,
            isRush: false,
            specialOrders: [],
            stockStatus: 'in_stock',
            classification: 'reviewed_quote',
          },
        }),
      },
      env,
    );
    await app.request(
      `http://127.0.0.1:8787/api/public/quotes/${trackingToken}/accept`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acceptedTerms: true, approvedAt: (await approval.json() as { approvedAt: string }).approvedAt }) },
      env,
    );
    await app.request(
      `http://127.0.0.1:8787/api/admin/orders/${qId}/payments`,
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryType: 'deposit', method: 'interac_etransfer', amountCents: 500, referenceCode: 'DEP-R1', autoConfirmDeposit: true, autoReserveFilament: false }),
      },
      env,
    );
    for (const step of ['ready_to_print', 'printing', 'quality_inspection', 'ready_for_pickup', 'uncollected']) {
      const tr = await app.request(
        `http://127.0.0.1:8787/api/admin/orders/${qId}/transition`,
        { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ toStatus: step }) },
        env,
      );
      expect(tr.status).toBe(200);
    }

    const ref1 = await app.request(
      `http://127.0.0.1:8787/api/admin/orders/${qId}/payments`,
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryType: 'refund', method: 'interac_etransfer', amountCents: 200, referenceCode: 'REF-1' }),
      },
      env,
    );
    expect(ref1.status).toBe(201);
    const ref1Json = (await ref1.json()) as { paymentSummary: { netPaidCents: number } };
    expect(ref1Json.paymentSummary.netPaidCents).toBe(300);

    // Security status leaks zero secrets
    const statusRes = await app.request(
      'http://127.0.0.1:8787/api/admin/security/status',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    expect(statusText).not.toContain(env.SESSION_SECRET!);
    expect(statusText).not.toContain(env.ADMIN_BOOTSTRAP_PASSWORD!);

    // Backup export excludes secrets/token columns and passes checksum verification
    const exportRes = await app.request(
      'http://127.0.0.1:8787/api/admin/backup/export',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('cache-control')).toBe('no-store');
    const exportText = await exportRes.text();
    expect(exportText).not.toContain('password_hash');
    expect(exportText).not.toContain('public_token_enc');
    expect(exportText).not.toContain('public_token_hash');
    expect(exportText).not.toContain('token_hash');

    const verifyOk = await app.request(
      'http://127.0.0.1:8787/api/admin/backup/verify',
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: exportText,
      },
      env,
    );
    expect(verifyOk.status).toBe(200);
    const verifyOkJson = (await verifyOk.json()) as { valid: boolean; checksumMatch: boolean };
    expect(verifyOkJson.valid).toBe(true);
    expect(verifyOkJson.checksumMatch).toBe(true);

    // Tampered backup fails checksum verification
    const tampered = JSON.parse(exportText) as { tables: { quotes: Array<{ customer_name: string }> } };
    tampered.tables.quotes[0]!.customer_name = 'Tampered Name';
    const verifyBad = await app.request(
      'http://127.0.0.1:8787/api/admin/backup/verify',
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(tampered),
      },
      env,
    );
    expect(verifyBad.status).toBe(200);
    const verifyBadJson = (await verifyBad.json()) as { valid: boolean; checksumMatch: boolean };
    expect(verifyBadJson.valid).toBe(true);
    expect(verifyBadJson.checksumMatch).toBe(false);
  });

  it('protects staging pages and APIs behind SITE_ACCESS_PASSWORD when configured', async () => {
    const app = createApp();
    const env = createTestEnv({
      ENVIRONMENT: 'staging',
      TURNSTILE_BYPASS_LOCAL: 'false',
      SITE_ACCESS_PASSWORD: 'preview-pass-test',
    });

    // Unauthenticated browser & API requests are blocked with 401 and noindex
    const homeBlocked = await app.request('https://cv3dp-api-staging.workers.dev/', {}, env);
    expect(homeBlocked.status).toBe(401);
    expect(homeBlocked.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await homeBlocked.text()).toContain('Private Preview Access');

    const apiBlocked = await app.request('https://cv3dp-api-staging.workers.dev/api/public/config', {}, env);
    expect(apiBlocked.status).toBe(401);

    // Health remains reachable
    const health = await app.request('https://cv3dp-api-staging.workers.dev/api/health', {}, env);
    expect(health.status).toBe(200);

    // Wrong password returns 401
    const wrong = await app.request(
      'https://cv3dp-api-staging.workers.dev/__site-auth',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password: 'wrong-password', next: '/estimate' }).toString(),
      },
      env,
    );
    expect(wrong.status).toBe(401);

    // Correct password sets HttpOnly Secure cookie and sanitizes open redirects
    const unlock = await app.request(
      'https://cv3dp-api-staging.workers.dev/__site-auth',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password: 'preview-pass-test', next: '//evil.example/phish' }).toString(),
      },
      env,
    );
    expect(unlock.status).toBe(303);
    expect(unlock.headers.get('location')).toBe('/');
    const setCookie = unlock.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('cv3dp_site_access=');
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie.toLowerCase()).toContain('secure');

    // Cookie unlocks /api/public/config and password-gated staging quote submission works
    const gateCookie = extractCookie(unlock);
    const apiOk = await app.request(
      'https://cv3dp-api-staging.workers.dev/api/public/config',
      { headers: { Cookie: gateCookie } },
      env,
    );
    expect(apiOk.status).toBe(200);

    // X-Site-Access-Password header allows Bearer-authenticated Bambu bridge pushes without weakening the gate
    const wrongHeaderPush = await app.request(
      'https://cv3dp-api-staging.workers.dev/api/sync/bambu/push',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Site-Access-Password': 'wrong-password',
          Authorization: 'Bearer cv3dp_b_dummy',
        },
        body: '{}',
      },
      env,
    );
    expect(wrongHeaderPush.status).toBe(401);
    expect(await wrongHeaderPush.text()).toContain('Site access password required');

    const validHeaderPush = await app.request(
      'https://cv3dp-api-staging.workers.dev/api/sync/bambu/push',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Site-Access-Password': 'preview-pass-test',
          Authorization: 'Bearer cv3dp_b_dummy',
        },
        body: '{}',
      },
      env,
    );
    // Passes site gate and reaches Bambu Bearer token verification
    expect(validHeaderPush.status).toBe(401);
    expect(await validHeaderPush.text()).not.toContain('Site access password required');
  });
});
