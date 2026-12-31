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
    SESSION_SECRET: 'test-session-secret-stage5-1234567890',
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

async function createBridgeToken(
  app: ReturnType<typeof createApp>,
  env: Env,
  cookie: string,
  label = 'Workshop PC Bridge',
) {
  const res = await app.request(
    'https://test.cv3dp.local/api/admin/sync/tokens',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ label }),
    },
    env,
  );
  expect(res.status).toBe(201);
  return (await res.json()) as {
    token: { id: number; label: string; tokenPrefix: string; isActive: boolean };
    plaintextToken: string;
  };
}

describe('Stage 5 Bambu Lab read-only sync, bridge tokens, safeguards & print reconciliation', () => {
  it('enforces Bearer auth on /api/sync/bambu/* and session cookie auth on Stage 5 admin routes', async () => {
    const app = createApp();
    const env = makeEnv();

    for (const path of ['/api/sync/bambu/push', '/api/sync/bambu/error']) {
      const noHeader = await app.request(
        `https://test.cv3dp.local${path}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
        env,
      );
      expect(noHeader.status).toBe(401);

      const badToken = await app.request(
        `https://test.cv3dp.local${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer invalid_token_xyz' },
          body: '{}',
        },
        env,
      );
      expect(badToken.status).toBe(401);
    }

    const adminChecks: Array<[string, string]> = [
      ['GET', '/api/admin/sync/tokens'],
      ['POST', '/api/admin/sync/tokens'],
      ['POST', '/api/admin/sync/simulate'],
      ['GET', '/api/admin/print-jobs'],
      ['POST', '/api/admin/print-jobs'],
      ['POST', '/api/admin/printers/1/link-slot'],
    ];
    for (const [method, path] of adminChecks) {
      const r = await app.request(`https://test.cv3dp.local${path}`, { method }, env);
      expect(r.status).toBe(401);
    }
  });

  it('hashes bridge tokens with SHA-256, never lists plaintext, and revokes cleanly', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);

    const created = await createBridgeToken(app, env, cookie, 'Garage Mini PC');
    expect(created.plaintextToken.startsWith('cv3dp_b_')).toBe(true);

    const dbRow = await env.DB.prepare('SELECT token_hash, token_prefix FROM bridge_tokens WHERE id = ?1')
      .bind(created.token.id)
      .first<{ token_hash: string; token_prefix: string }>();
    expect(dbRow?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(dbRow?.token_hash).not.toBe(created.plaintextToken);

    const listRes = await app.request(
      'https://test.cv3dp.local/api/admin/sync/tokens',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(created.plaintextToken);
    expect(listText).toContain(created.token.tokenPrefix);

    const delRes = await app.request(
      `https://test.cv3dp.local/api/admin/sync/tokens/${created.token.id}`,
      { method: 'DELETE', headers: { Cookie: cookie } },
      env,
    );
    expect(delRes.status).toBe(200);

    const afterRevoke = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${created.plaintextToken}`,
        },
        body: JSON.stringify({ printerCode: 'X2D', rawReport: { print: { gcode_state: 'IDLE' } } }),
      },
      env,
    );
    expect(afterRevoke.status).toBe(401);
  });

  it('keeps syncVerifiedOnHardware false for simulator, flips true on real bridge push, auto-creates RFID spools, and updates public catalogue', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const { plaintextToken } = await createBridgeToken(app, env, cookie);

    // 1. Simulated push must NOT mark hardware verified
    const simRes = await app.request(
      'https://test.cv3dp.local/api/admin/sync/simulate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ printerCode: 'X2D', scenario: 'ams_loaded' }),
      },
      env,
    );
    expect(simRes.status).toBe(200);
    const simBody = (await simRes.json()) as {
      spoolsCreated: number;
      unmatchedSlots: Array<{ slotIndex: number | null }>;
      isSimulated: boolean;
    };
    expect(simBody.isSimulated).toBe(true);
    expect(simBody.spoolsCreated).toBe(1);
    expect(simBody.unmatchedSlots).toHaveLength(1);

    const printersAfterSim = (await (
      await app.request('https://test.cv3dp.local/api/admin/printers', { headers: { Cookie: cookie } }, env)
    ).json()) as { printers: Array<{ code: string; syncVerifiedOnHardware: boolean; id: number }> };
    const x2dAfterSim = printersAfterSim.printers.find((p) => p.code === 'X2D')!;
    expect(x2dAfterSim.syncVerifiedOnHardware).toBe(false);

    // 2. Real bridge push creates RFID spool on slot 1 and flips syncVerifiedOnHardware = true
    const t1 = new Date(Date.now() + 60_000).toISOString();
    const realPush = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t1,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ota_ver: '01.02.00.00',
              ams: {
                ams: [
                  {
                    id: '0',
                    humidity_raw: '22',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Basic',
                        tray_color: '161616FF',
                        tray_uuid: 'REAL-RFID-BLK-001',
                        tray_weight: '1000',
                        remain: 80,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(realPush.status).toBe(200);
    const pushBody = (await realPush.json()) as { spoolsCreated: number; isSimulated: boolean };
    expect(pushBody.isSimulated).toBe(false);
    expect(pushBody.spoolsCreated).toBe(1);

    const printersAfterReal = (await (
      await app.request('https://test.cv3dp.local/api/admin/printers', { headers: { Cookie: cookie } }, env)
    ).json()) as { printers: Array<{ code: string; syncVerifiedOnHardware: boolean }> };
    expect(printersAfterReal.printers.find((p) => p.code === 'X2D')?.syncVerifiedOnHardware).toBe(true);

    const spoolsRes = (await (
      await app.request('https://test.cv3dp.local/api/admin/spools?status=active', { headers: { Cookie: cookie } }, env)
    ).json()) as {
      spools: Array<{
        id: number;
        rfidUid: string | null;
        productId: number;
        remainingG: number;
        location: string;
        amsSlot: number | null;
      }>;
    };
    const realSpool = spoolsRes.spools.find((s) => s.rfidUid === 'REAL-RFID-BLK-001')!;
    expect(realSpool).toBeDefined();
    expect(realSpool.location).toBe('x2d_ams');
    expect(realSpool.amsSlot).toBe(1);
    expect(realSpool.remainingG).toBe(800);

    // Public catalogue reflects the live RFID spool availability
    const catRes = await app.request('https://test.cv3dp.local/api/public/catalogue?material=PLA_BASIC', {}, env);
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as {
      items: Array<{ id: number; availableGrams: number; availabilityStatus: string }>;
    };
    const matchedProd = catJson.items.find((i) => i.id === realSpool.productId)!;
    expect(matchedProd).toBeDefined();
    expect(matchedProd.availableGrams).toBeGreaterThanOrEqual(800);
    expect(matchedProd.availabilityStatus).toBe('in_stock');
  });

  it('protects kitchen scale weight, ignores stale timestamps, handles untagged slot linking, and preserves spool/reservation on removal', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const { plaintextToken } = await createBridgeToken(app, env, cookie);

    const baseMs = Date.now() - 120_000;
    const t0 = new Date(baseMs).toISOString();

    // Seed RFID spool via bridge (800 g)
    const r0 = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t0,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Basic',
                        tray_color: '161616FF',
                        tray_uuid: 'RFID-SCALE-TEST',
                        tray_weight: '1000',
                        remain: 80,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(r0.status).toBe(200);

    const spoolsList = (await (
      await app.request('https://test.cv3dp.local/api/admin/spools?status=active', { headers: { Cookie: cookie } }, env)
    ).json()) as { spools: Array<{ id: number; productId: number; rfidUid: string | null }> };
    const rfidSpool = spoolsList.spools.find((s) => s.rfidUid === 'RFID-SCALE-TEST')!;

    // Reserve 100 g (15% allowance => 115 g reserved)
    const resv = await app.request(
      'https://test.cv3dp.local/api/admin/reservations',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          orderReference: 'ORD-S5-HOLD',
          reservePercent: 15,
          items: [{ spoolId: rfidSpool.id, estimatedGrams: 100 }],
        }),
      },
      env,
    );
    expect(resv.status).toBe(201);

    // Kitchen scale weigh: 700 - 250 tare = 450 g (reliability = 5)
    const weighRes = await app.request(
      `https://test.cv3dp.local/api/admin/spools/${rfidSpool.id}/adjust`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          method: 'physical_weighing',
          grossWeightG: 700,
          tareWeightG: 250,
          reason: 'Checked on kitchen scale',
        }),
      },
      env,
    );
    expect(weighRes.status).toBe(200);

    // Newer AMS sync reports 85% (850 g, reliability = 1) => MUST preserve 450 g and 115 g reserved!
    const t1 = new Date(baseMs + 90_000).toISOString();
    const rScaleGuard = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t1,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Basic',
                        tray_color: '161616FF',
                        tray_uuid: 'RFID-SCALE-TEST',
                        tray_weight: '1000',
                        remain: 85,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    const guardJson = (await rScaleGuard.json()) as {
      spoolsPreservedHigherReliability: number;
      spoolsUpdated: number;
    };
    expect(guardJson.spoolsPreservedHigherReliability).toBe(1);
    expect(guardJson.spoolsUpdated).toBe(0);

    const spoolAfterGuard = (await (
      await app.request(`https://test.cv3dp.local/api/admin/spools/${rfidSpool.id}`, { headers: { Cookie: cookie } }, env)
    ).json()) as { spool: { remainingG: number; reservedG: number } };
    expect(spoolAfterGuard.spool.remainingG).toBe(450);
    expect(spoolAfterGuard.spool.reservedG).toBe(115);

    // Stale timestamp (2 hours earlier than t1) => ignoredStale: true
    const tStale = new Date(baseMs - 2 * 60 * 60 * 1000).toISOString();
    const staleRes = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: tStale,
          rawReport: { print: { gcode_state: 'RUNNING' } },
        }),
      },
      env,
    );
    expect(staleRes.status).toBe(200);
    expect(((await staleRes.json()) as { ignoredStale?: boolean }).ignoredStale).toBe(true);

    // Untagged spool (remain: -1, no tray_uuid) => does NOT create duplicate spool, appears in unmatchedSlots
    const untaggedSpoolRes = await app.request(
      'https://test.cv3dp.local/api/admin/spools',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          productId: rfidSpool.productId,
          originalWeightG: 1000,
          remainingG: 620,
          emptySpoolWeightG: 250,
          location: 'storage_shelf',
          status: 'active',
        }),
      },
      env,
    );
    const { id: untaggedSpoolId } = (await untaggedSpoolRes.json()) as { id: number };

    const t2 = new Date(baseMs + 100_000).toISOString();
    const rUntagged = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t2,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Basic',
                        tray_color: '161616FF',
                        tray_uuid: 'RFID-SCALE-TEST',
                        tray_weight: '1000',
                        remain: 85,
                      },
                      {
                        id: '1',
                        tray_type: 'PETG',
                        tray_sub_brands: 'PETG HF',
                        tray_color: '0284C7FF',
                        tray_weight: '0',
                        remain: -1,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    const untaggedJson = (await rUntagged.json()) as {
      spoolsCreated: number;
      unmatchedSlots: Array<{ slotIndex: number | null; location: string }>;
    };
    expect(untaggedJson.spoolsCreated).toBe(0);
    expect(untaggedJson.unmatchedSlots).toHaveLength(1);
    expect(untaggedJson.unmatchedSlots[0]?.slotIndex).toBe(2);

    // Link existing spool to slot 2 (without touching weight)
    const linkRes = await app.request(
      'https://test.cv3dp.local/api/admin/printers/1/link-slot',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ spoolId: untaggedSpoolId, location: 'x2d_ams', amsSlot: 2 }),
      },
      env,
    );
    expect(linkRes.status).toBe(200);

    const t3 = new Date(baseMs + 110_000).toISOString();
    const rAfterLink = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t3,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Basic',
                        tray_color: '161616FF',
                        tray_uuid: 'RFID-SCALE-TEST',
                        tray_weight: '1000',
                        remain: 85,
                      },
                      {
                        id: '1',
                        tray_type: 'PETG',
                        tray_sub_brands: 'PETG HF',
                        tray_color: '0284C7FF',
                        tray_weight: '0',
                        remain: -1,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(((await rAfterLink.json()) as { unmatchedSlots: unknown[] }).unmatchedSlots).toHaveLength(0);
    const linkedSpoolCheck = (await (
      await app.request(`https://test.cv3dp.local/api/admin/spools/${untaggedSpoolId}`, { headers: { Cookie: cookie } }, env)
    ).json()) as { spool: { remainingG: number; reservedG: number } };
    expect(linkedSpoolCheck.spool.remainingG).toBe(620);
    expect(linkedSpoolCheck.spool.reservedG).toBe(0);

    // Spool removal preserves record, remaining_g (450), and reserved_g (115)
    const t4 = new Date(baseMs + 115_000).toISOString();
    const rRemove = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t4,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: { ams: [{ id: '0', tray: [{ id: '0' }, { id: '1' }, { id: '2' }, { id: '3' }] }] },
            },
          },
        }),
      },
      env,
    );
    expect(((await rRemove.json()) as { spoolsRemoved: number }).spoolsRemoved).toBe(2);

    const removedSpool = (await (
      await app.request(`https://test.cv3dp.local/api/admin/spools/${rfidSpool.id}`, { headers: { Cookie: cookie } }, env)
    ).json()) as {
      spool: { status: string; location: string; printerId: number | null; amsSlot: number | null; remainingG: number; reservedG: number };
    };
    expect(removedSpool.spool.status).toBe('active');
    expect(removedSpool.spool.location).toBe('storage_shelf');
    expect(removedSpool.spool.printerId).toBeNull();
    expect(removedSpool.spool.amsSlot).toBeNull();
    expect(removedSpool.spool.remainingG).toBe(450);
    expect(removedSpool.spool.reservedG).toBe(115);
  });

  it('prevents duplicate FINISH hours, reconciles personal/failed prints, blocks double-deduction, and handles offline error reporting', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const { plaintextToken } = await createBridgeToken(app, env, cookie);

    // Seed product & spool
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
          colourName: 'Test Slate',
          swatchHex: '#475569',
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
    const { id: productId } = (await catRes.json()) as { id: number };
    const spRes = await app.request(
      'https://test.cv3dp.local/api/admin/spools',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          productId,
          originalWeightG: 1000,
          remainingG: 500,
          emptySpoolWeightG: 250,
          location: 'x2d_ams',
          status: 'active',
        }),
      },
      env,
    );
    const { id: spoolId } = (await spRes.json()) as { id: number };

    const baseMs = Date.now() - 10_000;
    const t1 = new Date(baseMs).toISOString();
    const t2 = new Date(baseMs + 5_000).toISOString();

    // 1. Duplicate FINISH replay (different mc_percent 99 vs 100 bypasses 60s snapshot dedupe to test hours_recorded directly)
    for (const [ts, pct] of [
      [t1, 99],
      [t2, 100],
    ] as const) {
      const r = await app.request(
        'https://test.cv3dp.local/api/sync/bambu/push',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
          body: JSON.stringify({
            printerCode: 'X2D',
            reportedAt: ts,
            elapsedMinutes: 60,
            estimatedGrams: 35,
            rawReport: {
              print: {
                gcode_state: 'FINISH',
                mc_percent: pct,
                task_id: 'JOB-DUP-1',
                subtask_name: 'Desk_Hook.gcode.3mf',
              },
            },
          }),
        },
        env,
      );
      expect(r.status).toBe(200);
    }

    const jobCountRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM print_jobs WHERE external_job_key = ?1')
      .bind('X2D:job-dup-1')
      .first<{ cnt: number }>();
    expect(jobCountRow?.cnt).toBe(1);

    const printerAfterFinish = await env.DB.prepare('SELECT operating_hours FROM printers WHERE code = ?1')
      .bind('X2D')
      .first<{ operating_hours: number }>();
    expect(printerAfterFinish?.operating_hours).toBe(1);

    // 2. Reconcile finished job as personal (35 g) — no payments row created
    const jobsJson = (await (
      await app.request('https://test.cv3dp.local/api/admin/print-jobs', { headers: { Cookie: cookie } }, env)
    ).json()) as { jobs: Array<{ id: number; externalJobKey: string }> };
    const dupJob = jobsJson.jobs.find((j) => j.externalJobKey === 'X2D:job-dup-1')!;

    const recPersonal = await app.request(
      `https://test.cv3dp.local/api/admin/print-jobs/${dupJob.id}/reconcile`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ classification: 'personal', spoolId, grams: 35 }),
      },
      env,
    );
    expect(recPersonal.status).toBe(200);

    const payCount = await env.DB.prepare('SELECT COUNT(*) as cnt FROM payments').first<{ cnt: number }>();
    expect(payCount?.cnt).toBe(0);

    const adjRow = await env.DB.prepare(
      `SELECT method, is_personal_print, delta_g FROM spool_adjustments WHERE spool_id = ?1 ORDER BY id DESC LIMIT 1`,
    )
      .bind(spoolId)
      .first<{ method: string; is_personal_print: number; delta_g: number }>();
    expect(adjRow).toMatchObject({ method: 'personal_print', is_personal_print: 1, delta_g: -35 });

    // Reconciling a second time returns 409 ALREADY_RECONCILED
    const recAgain = await app.request(
      `https://test.cv3dp.local/api/admin/print-jobs/${dupJob.id}/reconcile`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ classification: 'personal', spoolId, grams: 35 }),
      },
      env,
    );
    expect(recAgain.status).toBe(409);
    expect(((await recAgain.json()) as { code?: string }).code).toBe('ALREADY_RECONCILED');

    // 3. FAILED job reconcile: deducts 12 g waste, increments total_wasted_grams, does NOT double-increment failed_print_count
    const tFail = new Date(baseMs + 8_000).toISOString();
    await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: tFail,
          elapsedMinutes: 30,
          estimatedGrams: 12,
          rawReport: {
            print: { gcode_state: 'FAILED', mc_percent: 22, task_id: 'JOB-FAIL-1', subtask_name: 'Tall_Vase.gcode.3mf' },
          },
        }),
      },
      env,
    );
    const failJobs = (await (
      await app.request('https://test.cv3dp.local/api/admin/print-jobs?filter=unreconciled', { headers: { Cookie: cookie } }, env)
    ).json()) as { jobs: Array<{ id: number; externalJobKey: string }> };
    const failJob = failJobs.jobs.find((j) => j.externalJobKey === 'X2D:job-fail-1')!;

    const recFail = await app.request(
      `https://test.cv3dp.local/api/admin/print-jobs/${failJob.id}/reconcile`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ classification: 'failed', spoolId, grams: 12 }),
      },
      env,
    );
    expect(recFail.status).toBe(200);

    const printerStats = await env.DB.prepare(
      'SELECT failed_print_count, total_wasted_grams, operating_hours FROM printers WHERE code = ?1',
    )
      .bind('X2D')
      .first<{ failed_print_count: number; total_wasted_grams: number; operating_hours: number }>();
    expect(printerStats).toMatchObject({
      failed_print_count: 1,
      total_wasted_grams: 12,
      operating_hours: 1.5,
    });

    // 4. Business order double-deduction prevention
    const quoteRes = await app.request(
      'https://test.cv3dp.local/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Sam Buyer',
          customerEmail: 'sam@example.invalid',
          externalModelUrl: 'https://makerworld.com/en/models/77777',
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Test Slate', productId }],
          quantity: 1,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(quoteRes.status).toBe(201);
    const quoteRow = await env.DB.prepare('SELECT id FROM quotes ORDER BY id DESC LIMIT 1').first<{ id: number }>();
    const resvBiz = await app.request(
      'https://test.cv3dp.local/api/admin/reservations',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          quoteId: quoteRow!.id,
          orderReference: 'CV-BIZ-DEDUPE',
          reservePercent: 15,
          items: [{ spoolId, estimatedGrams: 50 }],
        }),
      },
      env,
    );
    const { ids: resvIds } = (await resvBiz.json()) as { ids: number[] };
    const consumeRes = await app.request(
      `https://test.cv3dp.local/api/admin/reservations/${resvIds[0]}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ action: 'consume', actualConsumedGrams: 50 }),
      },
      env,
    );
    expect(consumeRes.status).toBe(200);
    // Spool weight is now 500 - 35 - 12 - 50 = 403 g
    const tBiz = new Date(baseMs + 9_000).toISOString();
    await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: tBiz,
          elapsedMinutes: 45,
          estimatedGrams: 50,
          rawReport: {
            print: { gcode_state: 'FINISH', mc_percent: 100, task_id: 'JOB-BIZ-1', subtask_name: 'Order_Bracket.gcode.3mf' },
          },
        }),
      },
      env,
    );
    const bizJobs = (await (
      await app.request('https://test.cv3dp.local/api/admin/print-jobs?filter=unreconciled', { headers: { Cookie: cookie } }, env)
    ).json()) as { jobs: Array<{ id: number; externalJobKey: string }> };
    const bizJob = bizJobs.jobs.find((j) => j.externalJobKey === 'X2D:job-biz-1')!;
    const recBiz = await app.request(
      `https://test.cv3dp.local/api/admin/print-jobs/${bizJob.id}/reconcile`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ classification: 'business', quoteId: quoteRow!.id, spoolId, grams: 50 }),
      },
      env,
    );
    expect(recBiz.status).toBe(200);
    expect(((await recBiz.json()) as { deductionSkippedReason: string }).deductionSkippedReason).toBe(
      'Already consumed via order reservation',
    );
    const spoolAfterBiz = await env.DB.prepare('SELECT remaining_g FROM spools WHERE id = ?1')
      .bind(spoolId)
      .first<{ remaining_g: number }>();
    expect(spoolAfterBiz?.remaining_g).toBe(403);

    // 5. Bridge error reporting marks printer error/offline + logs sync_problem; manual offline print logging still succeeds
    const errRes = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/error',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({ printerCode: 'X2D', errorMessage: 'TLS connection refused on LAN port 8883' }),
      },
      env,
    );
    expect(errRes.status).toBe(200);
    const printerErrRow = await env.DB.prepare(
      'SELECT id, last_sync_status, availability_status FROM printers WHERE code = ?1',
    )
      .bind('X2D')
      .first<{ id: number; last_sync_status: string; availability_status: string }>();
    expect(printerErrRow).toMatchObject({ last_sync_status: 'error', availability_status: 'offline' });

    const notifRow = await env.DB.prepare(
      `SELECT event_type FROM notification_logs WHERE event_type = 'sync_problem' ORDER BY id DESC LIMIT 1`,
    ).first<{ event_type: string }>();
    expect(notifRow?.event_type).toBe('sync_problem');

    const manualRes = await app.request(
      'https://test.cv3dp.local/api/admin/print-jobs',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          printerId: printerErrRow!.id,
          subtaskName: 'Offline SD Card Print',
          classification: 'personal',
          spoolId,
          grams: 10,
          durationMinutes: 30,
        }),
      },
      env,
    );
    expect(manualRes.status).toBe(201);
    const spoolFinal = await env.DB.prepare('SELECT remaining_g FROM spools WHERE id = ?1')
      .bind(spoolId)
      .first<{ remaining_g: number }>();
    expect(spoolFinal?.remaining_g).toBe(393);
  });

  it('auto-archives matching unopened box FIFO on new RFID spool (>=90%), migrates reservations/cost, and disambiguates sub-brands', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const { plaintextToken } = await createBridgeToken(app, env, cookie);

    // Use the real seeded Bambu catalogue (where Aero Black comes before Black, and Support for ABS comes before White)
    const getProdId = async (materialCode: string, colourName: string): Promise<number> => {
      const row = await env.DB.prepare(
        `SELECT id FROM filament_products WHERE manufacturer = 'Bambu Lab' AND material_code = ?1 AND colour_name = ?2 LIMIT 1`,
      )
        .bind(materialCode, colourName)
        .first<{ id: number }>();
      expect(row?.id).toBeTruthy();
      return Number(row!.id);
    };

    const aeroBlackId = await getProdId('PLA_BASIC', 'Aero Black');
    const plainBlackId = await getProdId('PLA_BASIC', 'Black');
    const supportAbsId = await getProdId('ABS', 'Support for ABS');
    const absWhiteId = await getProdId('ABS', 'White');
    expect(aeroBlackId).toBeLessThan(plainBlackId);
    expect(supportAbsId).toBeLessThan(absWhiteId);

    // Add TWO unopened PLA Basic Black boxes (FIFO test) and ONE unopened ABS White box
    const addUnopened = async (productId: number, costCents: number, notes: string) => {
      const r = await app.request(
        'https://test.cv3dp.local/api/admin/spools',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            productId,
            originalWeightG: 1000,
            remainingG: 1000,
            location: 'unopened_stock',
            purchaseDate: '2026-12-01',
            purchaseCostCadCents: costCents,
            notes,
          }),
        },
        env,
      );
      expect(r.status).toBe(201);
      return (await r.json()) as { id: number; spoolCode: string };
    };

    const boxBlack1 = await addUnopened(plainBlackId, 2399, 'Unopened PLA Basic Black #1');
    const boxBlack2 = await addUnopened(plainBlackId, 2499, 'Unopened PLA Basic Black #2');
    const boxAbsWhite = await addUnopened(absWhiteId, 2799, 'Unopened ABS White');

    // Reserve 150 g on boxBlack1 (trigger automatically sets reserved_g = 150) to verify migration to the new RFID spool
    await env.DB.prepare(
      `INSERT INTO spool_reservations (
         spool_id, product_id, order_reference, estimated_grams, reserve_percent,
         reserved_grams, status, risk_level, notes, created_at
       ) VALUES (?1, ?2, 'ORD-RES-1', 130, 15, 150, 'active', 'standard', 'Order reservation', '2026-12-29T00:00:00Z')`,
    )
      .bind(boxBlack1.id, plainBlackId)
      .run();

    const baseMs = Date.now() + 60_000;
    const t1 = new Date(baseMs).toISOString();

    // Load 1 new PLA Basic Black (100%) + 1 new ABS White (98%) into AMS 2 Pro
    const pushRes = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t1,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Basic',
                        tray_color: '000000FF',
                        tray_uuid: 'RFID-NEW-BLACK-1',
                        tray_weight: '1000',
                        remain: 100,
                      },
                      {
                        id: '1',
                        tray_type: 'ABS',
                        tray_sub_brands: 'ABS',
                        tray_color: 'FFFFFFFF',
                        tray_uuid: 'RFID-NEW-ABS-WHITE-1',
                        tray_weight: '1000',
                        remain: 98,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(pushRes.status).toBe(200);
    const pushJson = (await pushRes.json()) as {
      spoolsCreated: number;
      unopenedArchived: number;
      warnings: string[];
    };
    expect(pushJson.spoolsCreated).toBe(2);
    expect(pushJson.unopenedArchived).toBe(2);

    // Verify sub-brand disambiguation picked plain Black (NOT Aero Black) and ABS White (NOT Support for ABS)
    const newBlack = await env.DB.prepare(
      'SELECT id, spool_code, product_id, remaining_g, reserved_g, purchase_cost_cad_cents, notes FROM spools WHERE rfid_uid = ?1',
    )
      .bind('RFID-NEW-BLACK-1')
      .first<{
        id: number;
        spool_code: string;
        product_id: number;
        remaining_g: number;
        reserved_g: number;
        purchase_cost_cad_cents: number | null;
        notes: string;
      }>();
    expect(newBlack?.product_id).toBe(plainBlackId);
    expect(newBlack?.reserved_g).toBe(150);
    expect(newBlack?.purchase_cost_cad_cents).toBe(2399);
    expect(newBlack?.notes).toContain(boxBlack1.spoolCode);

    const newAbsWhite = await env.DB.prepare(
      'SELECT id, product_id, purchase_cost_cad_cents FROM spools WHERE rfid_uid = ?1',
    )
      .bind('RFID-NEW-ABS-WHITE-1')
      .first<{ id: number; product_id: number; purchase_cost_cad_cents: number | null }>();
    expect(newAbsWhite?.product_id).toBe(absWhiteId);
    expect(newAbsWhite?.purchase_cost_cad_cents).toBe(2799);

    // Verify boxBlack1 & boxAbsWhite were archived with 0g, while boxBlack2 remains active in unopened_stock!
    const archived1 = await env.DB.prepare('SELECT status, remaining_g, reserved_g FROM spools WHERE id = ?1')
      .bind(boxBlack1.id)
      .first<{ status: string; remaining_g: number; reserved_g: number }>();
    expect(archived1).toEqual({ status: 'archived', remaining_g: 0, reserved_g: 0 });

    const remainingBox2 = await env.DB.prepare('SELECT status, remaining_g, location FROM spools WHERE id = ?1')
      .bind(boxBlack2.id)
      .first<{ status: string; remaining_g: number; location: string }>();
    expect(remainingBox2).toEqual({ status: 'active', remaining_g: 1000, location: 'unopened_stock' });

    const archivedAbs = await env.DB.prepare('SELECT status, remaining_g FROM spools WHERE id = ?1')
      .bind(boxAbsWhite.id)
      .first<{ status: string; remaining_g: number }>();
    expect(archivedAbs).toEqual({ status: 'archived', remaining_g: 0 });

    // Verify reservation row moved onto the new RFID spool
    const resRow = await env.DB.prepare('SELECT spool_id, status FROM spool_reservations WHERE order_reference = ?1')
      .bind('ORD-RES-1')
      .first<{ spool_id: number; status: string }>();
    expect(resRow).toEqual({ spool_id: newBlack!.id, status: 'active' });

    // Re-syncing the same already-known RFID spool at 100% must NEVER archive boxBlack2!
    const t2 = new Date(baseMs + 70_000).toISOString();
    const resync = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: t2,
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Basic',
                        tray_color: '000000FF',
                        tray_uuid: 'RFID-NEW-BLACK-1',
                        tray_weight: '1000',
                        remain: 100,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    const resyncJson = (await resync.json()) as { unopenedArchived: number };
    expect(resyncJson.unopenedArchived).toBe(0);
    const box2StillActive = await env.DB.prepare('SELECT status, remaining_g FROM spools WHERE id = ?1')
      .bind(boxBlack2.id)
      .first<{ status: string; remaining_g: number }>();
    expect(box2StillActive).toEqual({ status: 'active', remaining_g: 1000 });
  });

  it('handles two-packet remain=-1 flow: archives on first >=90% reading and spares unopened stock on used (<90%) spool', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const { plaintextToken } = await createBridgeToken(app, env, cookie);

    const candyRow = await env.DB.prepare(
      `SELECT id FROM filament_products WHERE manufacturer = 'Bambu Lab' AND material_code = 'PLA_SILK' AND colour_name = 'Silk+ Candy Red' LIMIT 1`,
    ).first<{ id: number }>();
    expect(candyRow?.id).toBeTruthy();
    const candyRedId = Number(candyRow!.id);

    // Seed ONE unopened Candy Red spool
    const boxRes = await app.request(
      'https://test.cv3dp.local/api/admin/spools',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          productId: candyRedId,
          originalWeightG: 1000,
          remainingG: 1000,
          location: 'unopened_stock',
          notes: 'Spare Candy Red',
        }),
      },
      env,
    );
    const spareBox = (await boxRes.json()) as { id: number };

    const baseMs = Date.now() + 120_000;

    // 1. Insert a USED Candy Red spool whose AMS initially sends remain = -1 (unknown)
    const p1 = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: new Date(baseMs).toISOString(),
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Silk+',
                        tray_color: 'D02727FF',
                        tray_uuid: 'RFID-USED-CANDY-18',
                        tray_weight: '1000',
                        remain: -1,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(((await p1.json()) as { unopenedArchived: number }).unopenedArchived).toBe(0);

    // 2. AMS finishes measuring the used spool: 18% (180 g) -> MUST NOT archive spareBox!
    const p2 = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: new Date(baseMs + 10_000).toISOString(),
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Silk+',
                        tray_color: 'D02727FF',
                        tray_uuid: 'RFID-USED-CANDY-18',
                        tray_weight: '1000',
                        remain: 18,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(((await p2.json()) as { unopenedArchived: number }).unopenedArchived).toBe(0);
    const spareAfterUsed = await env.DB.prepare('SELECT status, remaining_g FROM spools WHERE id = ?1')
      .bind(spareBox.id)
      .first<{ status: string; remaining_g: number }>();
    expect(spareAfterUsed).toEqual({ status: 'active', remaining_g: 1000 });

    // 3. Now insert a BRAND NEW Candy Red spool: packet 1 sends remain = -1, packet 2 sends remain = 100
    const p3 = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: new Date(baseMs + 20_000).toISOString(),
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '1',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Silk+',
                        tray_color: 'D02727FF',
                        tray_uuid: 'RFID-FRESH-CANDY-100',
                        tray_weight: '1000',
                        remain: -1,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(((await p3.json()) as { unopenedArchived: number }).unopenedArchived).toBe(0);

    const p4 = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: new Date(baseMs + 30_000).toISOString(),
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '1',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Silk+',
                        tray_color: 'D02727FF',
                        tray_uuid: 'RFID-FRESH-CANDY-100',
                        tray_weight: '1000',
                        remain: 100,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(((await p4.json()) as { unopenedArchived: number }).unopenedArchived).toBe(1);

    const spareAfterFresh = await env.DB.prepare('SELECT status, remaining_g FROM spools WHERE id = ?1')
      .bind(spareBox.id)
      .first<{ status: string; remaining_g: number }>();
    expect(spareAfterFresh).toEqual({ status: 'archived', remaining_g: 0 });
  });

  it('matches dual-colour Bambu RFID spools (tray.cols) to exact multi-colour catalogue rows like Silk Midnight Blaze', async () => {
    const app = createApp();
    const env = makeEnv();
    const cookie = await loginAdmin(app, env);
    const { plaintextToken } = await createBridgeToken(app, env, cookie);

    const midnightRow = await env.DB.prepare(
      `SELECT id FROM filament_products WHERE manufacturer = 'Bambu Lab' AND colour_name = 'Silk Midnight Blaze (Blue-Red)' LIMIT 1`,
    ).first<{ id: number }>();
    expect(midnightRow?.id).toBeTruthy();

    const pushRes = await app.request(
      'https://test.cv3dp.local/api/sync/bambu/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plaintextToken}` },
        body: JSON.stringify({
          printerCode: 'X2D',
          reportedAt: new Date(Date.now() + 180_000).toISOString(),
          rawReport: {
            print: {
              gcode_state: 'IDLE',
              home_flag: 0x80,
              ams: {
                ams: [
                  {
                    id: '0',
                    tray: [
                      {
                        id: '0',
                        tray_type: 'PLA',
                        tray_sub_brands: 'PLA Silk',
                        tray_color: '0047BBFF',
                        cols: ['0047BBFF', '7D1B49FF'],
                        tray_uuid: 'RFID-DUAL-MIDNIGHT-BLAZE',
                        tray_weight: '1000',
                        remain: 24,
                      },
                    ],
                  },
                ],
              },
            },
          },
        }),
      },
      env,
    );
    expect(pushRes.status).toBe(200);
    const matched = await env.DB.prepare('SELECT product_id, remaining_g FROM spools WHERE rfid_uid = ?1')
      .bind('RFID-DUAL-MIDNIGHT-BLAZE')
      .first<{ product_id: number; remaining_g: number }>();
    expect(matched).toEqual({ product_id: Number(midnightRow!.id), remaining_g: 240 });
  });
});
