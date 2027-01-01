import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function createTestEnv(): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    PUBLIC_BASE_URL: 'http://127.0.0.1:8787',
    TURNSTILE_BYPASS_LOCAL: 'true',
    SESSION_SECRET: 'test-session-secret-stage2-0123456789',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@test.local',
    ADMIN_BOOTSTRAP_PASSWORD: 'StrongLocalTestPassword!123',
  };
}

async function loginAdmin(app: ReturnType<typeof createApp>, env: Env): Promise<string> {
  const res = await app.request(
    'http://127.0.0.1:8787/api/admin/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@test.local', password: 'StrongLocalTestPassword!123' }),
    },
    env,
  );
  expect(res.status).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

describe('CV3DP Stage 2 Inventory, Catalogue & Atomic Reservation API tests', () => {
  it('seeds authentic Bambu Lab SpoolmanDB catalogue with Canadian spool prices and no leaked secrets publicly', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    const catRes = await app.request('http://127.0.0.1:8787/api/admin/catalogue', { headers: { Cookie: cookie } }, env);
    expect(catRes.status).toBe(200);
    const cat = (await catRes.json()) as {
      count: number;
      products: Array<{
        id: number;
        manufacturer: string;
        materialCode: string;
        colourName: string;
        retailPriceCadCents: number | null;
        swatchHex: string;
        productName: string;
        isActive: boolean;
      }>;
    };
    expect(cat.count).toBeGreaterThanOrEqual(300);
    const bambu = cat.products.filter((p) => p.manufacturer === 'Bambu Lab');
    expect(bambu.length).toBeGreaterThanOrEqual(300);
    expect(bambu.filter(p => (p.retailPriceCadCents ?? 0) > 0)).toHaveLength(328);
    const retail = (code: string, colour: string) =>
      bambu.find(p => p.materialCode === code && p.colourName === colour)?.retailPriceCadCents;
    expect(retail('PLA_BASIC', 'Black')).toBe(2299);
    expect(retail('PLA_BASIC', 'Aero Black')).toBe(5799);
    expect(retail('PETG_BASIC_HF', 'Lime Green')).toBe(2199);
    expect(retail('PETG_BASIC_HF', 'HF Lime Green')).toBe(2199);
    expect(retail('PLA_BASIC', 'Lite Black')).toBe(2299);
    expect(retail('PLA_SILK', 'Silk Blue')).toBe(2299);
    expect(retail('TPU', 'Black')).toBe(5399);
    expect(retail('PA_CF', 'Support for PA/PET')).toBe(4499);
    expect(retail('TPU', 'Blaze')).toBe(7699);
    expect(retail('TPU', 'Frozen')).toBe(7699);
    expect(retail('TPU', 'Quicksilver')).toBe(5399);
    const active = bambu.filter(p => p.isActive);
    expect(active).toHaveLength(305);
    expect(active.some(p => /^Lite /.test(p.colourName))).toBe(false);
    expect(active.some(p => p.colourName === 'Support for PA/PET')).toBe(false);
    expect(active.some(p => p.colourName === 'Support for PLA White')).toBe(false);
    expect(active.filter(p => p.productName === 'TPU for AMS')).toHaveLength(7);
    expect(active.filter(p => p.productName === 'PLA Silk Multi-Color')).toHaveLength(10);
    expect(active.filter(p => p.productName === 'PLA Silk+')).toHaveLength(13);
    expect(active.find(p => p.colourName === 'Silk Midnight Blaze (Blue-Red)')).toMatchObject({
      productName: 'PLA Silk Multi-Color', retailPriceCadCents: 3199,
    });
    expect(active.find(p => p.colourName === 'For AMS Black')).toMatchObject({
      productName: 'TPU for AMS', retailPriceCadCents: 4999,
    });
    expect(active.find(p => p.colourName === 'Support for PLA/PETG Nature')?.productName).toBe('Support for PLA/PETG');
    expect(active.find(p => p.colourName === 'Support for ABS')?.productName).toBe('Support for ABS');


    const pubRes = await app.request('http://127.0.0.1:8787/api/public/catalogue?material=PLA_BASIC', {}, env);
    expect(pubRes.status).toBe(200);
    const pub = (await pubRes.json()) as { items: Array<Record<string, unknown>> };
    expect(pub.items.length).toBeGreaterThan(20);
    expect(pub.items[0]?.availabilityStatus).toBe('special_order');
    expect(pub.items[0]?.purchaseCostCadCents).toBeUndefined();
    expect(pub.items[0]?.rfidUid).toBeUndefined();
    expect(pub.items[0]?.spoolCode).toBeUndefined();

    // Internal support filaments and PVA stay in admin catalogue but are hidden from customers
    expect(cat.products.some((p) => p.colourName.toLowerCase().includes('support'))).toBe(true);
    const pubAllRes = await app.request('http://127.0.0.1:8787/api/public/catalogue', {}, env);
    expect(pubAllRes.status).toBe(200);
    const pubAll = (await pubAllRes.json()) as {
      items: Array<{ colourName: string; productName: string; materialType: string }>;
    };
    expect(pubAll.items.some((i) => i.colourName.toLowerCase().includes('support'))).toBe(false);
    expect(pubAll.items.some((i) => i.productName.toLowerCase().includes('support'))).toBe(false);
    expect(pubAll.items.some((i) => i.materialType.toUpperCase() === 'PVA')).toBe(false);
  });

  it('tracks multiple physical spools independently, supports scale/percent/personal print adjustments, and blocks stale AMS overwrites', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    // Pick Bambu Lab PLA Basic Black
    const catRes = await app.request(
      'http://127.0.0.1:8787/api/admin/catalogue?material=PLA_BASIC&q=black',
      { headers: { Cookie: cookie } },
      env,
    );
    const cat = (await catRes.json()) as { products: Array<{ id: number; colourName: string }> };
    const black = cat.products.find((p) => p.colourName.toLowerCase() === 'black')!;
    expect(black).toBeDefined();

    // Create 2 distinct spools of the same product
    const sp1Res = await app.request(
      'http://127.0.0.1:8787/api/admin/spools',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          spoolCode: 'SP-A001',
          productId: black.id,
          rfidUid: 'RFID-TEST-001',
          originalWeightG: 1000,
          remainingG: 1000,
          emptySpoolWeightG: 250,
          purchaseCostCadCents: 2199,
          location: 'x2d_ams',
          amsSlot: 1,
        }),
      },
      env,
    );
    expect(sp1Res.status).toBe(201);
    const sp1 = (await sp1Res.json()) as { id: number };

    const sp2Res = await app.request(
      'http://127.0.0.1:8787/api/admin/spools',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          spoolCode: 'SP-A002',
          productId: black.id,
          originalWeightG: 1000,
          remainingG: 400,
          emptySpoolWeightG: 250,
          location: 'storage_shelf',
        }),
      },
      env,
    );
    expect(sp2Res.status).toBe(201);
    const sp2 = (await sp2Res.json()) as { id: number };

    // Duplicate RFID rejected with 409
    const dupRfid = await app.request(
      'http://127.0.0.1:8787/api/admin/spools',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ productId: black.id, rfidUid: 'RFID-TEST-001' }),
      },
      env,
    );
    expect(dupRfid.status).toBe(409);

    // Percent quick adjust on sp2 (25% of 1000 = 250g)
    const pctRes = await app.request(
      `http://127.0.0.1:8787/api/admin/spools/${sp2.id}/adjust`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ method: 'percent_estimate', percent: 25 }),
      },
      env,
    );
    expect(pctRes.status).toBe(200);
    expect(((await pctRes.json()) as { remainingG: number }).remainingG).toBe(250);

    // Personal print deduction on sp1 (-50g -> 950g)
    const personalRes = await app.request(
      `http://127.0.0.1:8787/api/admin/spools/${sp1.id}/adjust`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ method: 'personal_print', deductGrams: 50, reason: 'Household clip' }),
      },
      env,
    );
    expect(personalRes.status).toBe(200);
    expect(((await personalRes.json()) as { remainingG: number }).remainingG).toBe(950);

    // Physical kitchen scale weighing on sp1 (900g gross - 250g tare = 650g, reliability=5)
    const scaleRes = await app.request(
      `http://127.0.0.1:8787/api/admin/spools/${sp1.id}/adjust`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ method: 'physical_weighing', grossWeightG: 900, tareWeightG: 250 }),
      },
      env,
    );
    expect(scaleRes.status).toBe(200);
    const scaleJson = (await scaleRes.json()) as { remainingG: number; measurementReliability: number };
    expect(scaleJson.remainingG).toBe(650);
    expect(scaleJson.measurementReliability).toBe(5);

    // Lower-reliability AMS sync reading MUST be rejected (409)
    const amsRes = await app.request(
      `http://127.0.0.1:8787/api/admin/spools/${sp1.id}/adjust`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          method: 'ams_sync',
          percent: 80,
          measuredAt: new Date(Date.now() + 60_000).toISOString(),
        }),
      },
      env,
    );
    expect(amsRes.status).toBe(409);

    // Spool detail shows history including personal print flag
    const detailRes = await app.request(
      `http://127.0.0.1:8787/api/admin/spools/${sp1.id}`,
      { headers: { Cookie: cookie } },
      env,
    );
    const detail = (await detailRes.json()) as {
      spool: { remainingG: number };
      adjustments: Array<{ method: string; isPersonalPrint: boolean }>;
    };
    expect(detail.spool.remainingG).toBe(650);
    expect(detail.adjustments.some((a) => a.method === 'personal_print' && a.isPersonalPrint)).toBe(true);
    expect(detail.adjustments.some((a) => a.method === 'physical_weighing')).toBe(true);

    // Public catalogue now shows PLA Basic Black as in_stock with 900g (650 + 250) and NO private cost/RFID
    const pubRes = await app.request('http://127.0.0.1:8787/api/public/catalogue?material=PLA_BASIC&availability=in_stock', {}, env);
    const pub = (await pubRes.json()) as { items: Array<{ colourName: string; availableGrams: number; availabilityStatus: string }> };
    const pubBlack = pub.items.find((i) => i.colourName.toLowerCase() === 'black');
    expect(pubBlack?.availabilityStatus).toBe('in_stock');
    expect(pubBlack?.availableGrams).toBe(900);
  });

  it('prevents double-booking via simultaneous reservations, rolls back partial multi-spool batches, and supports consume/release', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    const catRes = await app.request(
      'http://127.0.0.1:8787/api/admin/catalogue?material=PLA_BASIC&q=black',
      { headers: { Cookie: cookie } },
      env,
    );
    const black = ((await catRes.json()) as { products: Array<{ id: number }> }).products[0]!;

    const s1 = ((await (
      await app.request(
        'http://127.0.0.1:8787/api/admin/spools',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ spoolCode: 'SP-R1', productId: black.id, originalWeightG: 1000, remainingG: 500 }),
        },
        env,
      )
    ).json()) as { id: number }).id;

    const s2 = ((await (
      await app.request(
        'http://127.0.0.1:8787/api/admin/spools',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ spoolCode: 'SP-R2', productId: black.id, originalWeightG: 1000, remainingG: 100 }),
        },
        env,
      )
    ).json()) as { id: number }).id;

    // 1. Multi-spool atomic rollback: s1 has 500 (enough for 200), s2 has 100 (NOT enough for 200)
    const badBatch = await app.request(
      'http://127.0.0.1:8787/api/admin/reservations',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          orderReference: 'ORD-ROLLBACK',
          reservePercent: 15,
          items: [
            { spoolId: s1, estimatedGrams: 150 },
            { spoolId: s2, estimatedGrams: 150 },
          ],
        }),
      },
      env,
    );
    expect(badBatch.status).toBe(409);

    const s1AfterRollback = ((await (
      await app.request(`http://127.0.0.1:8787/api/admin/spools/${s1}`, { headers: { Cookie: cookie } }, env)
    ).json()) as { spool: { reservedG: number } }).spool;
    expect(s1AfterRollback.reservedG).toBe(0);

    // 2. Simultaneous conflicting reservations for 300g (+15% = 345g each) on 500g spool
    const [rA, rB] = await Promise.all([
      app.request(
        'http://127.0.0.1:8787/api/admin/reservations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ orderReference: 'ORD-A', reservePercent: 15, items: [{ spoolId: s1, estimatedGrams: 300 }] }),
        },
        env,
      ),
      app.request(
        'http://127.0.0.1:8787/api/admin/reservations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ orderReference: 'ORD-B', reservePercent: 15, items: [{ spoolId: s1, estimatedGrams: 300 }] }),
        },
        env,
      ),
    ]);
    const statuses = [rA.status, rB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winningBody = (await (rA.status === 201 ? rA : rB).json()) as { ids: number[] };
    const resId = winningBody.ids[0]!;

    // 3. Consume reservation with actual 290g -> releases 345g reserved, deducts 290g physical (500 -> 210g)
    const consumeRes = await app.request(
      `http://127.0.0.1:8787/api/admin/reservations/${resId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ action: 'consume', actualConsumedGrams: 290 }),
      },
      env,
    );
    expect(consumeRes.status).toBe(200);

    const s1AfterConsume = (await (
      await app.request(`http://127.0.0.1:8787/api/admin/spools/${s1}`, { headers: { Cookie: cookie } }, env)
    ).json()) as { spool: { remainingG: number; reservedG: number; availableG: number }; adjustments: Array<{ method: string }> };
    expect(s1AfterConsume.spool.remainingG).toBe(210);
    expect(s1AfterConsume.spool.reservedG).toBe(0);
    expect(s1AfterConsume.spool.availableG).toBe(210);
    expect(s1AfterConsume.adjustments[0]?.method).toBe('business_print');

    // Public catalogue reflects limited_stock (210g + 100g = 310g in_stock, or test s2 release)
    const r2 = (await (
      await app.request(
        'http://127.0.0.1:8787/api/admin/reservations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ orderReference: 'ORD-REL', reservePercent: 0, items: [{ spoolId: s2, estimatedGrams: 80 }] }),
        },
        env,
      )
    ).json()) as { ids: number[] };

    const relRes = await app.request(
      `http://127.0.0.1:8787/api/admin/reservations/${r2.ids[0]}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ action: 'release' }),
      },
      env,
    );
    expect(relRes.status).toBe(200);
    const s2After = ((await (
      await app.request(`http://127.0.0.1:8787/api/admin/spools/${s2}`, { headers: { Cookie: cookie } }, env)
    ).json()) as { spool: { reservedG: number; remainingG: number } }).spool;
    expect(s2After.reservedG).toBe(0);
    expect(s2After.remainingG).toBe(100);
  });

  it('previews bulk spool import with duplicate detection and commits cleanly', async () => {
    const app = createApp();
    const env = createTestEnv();
    const cookie = await loginAdmin(app, env);

    const previewRes = await app.request(
      'http://127.0.0.1:8787/api/admin/inventory/import/preview',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          rows: [
            { spool_code: 'SP-IMP1', manufacturer: 'Bambu Lab', material_code: 'PLA_BASIC', colour_name: 'White', remaining_g: 800, location: 'storage_shelf' },
            { spool_code: 'SP-IMP1', manufacturer: 'Bambu Lab', material_code: 'PLA_BASIC', colour_name: 'White', remaining_g: 500, location: 'storage_shelf' },
            { spool_code: 'SP-IMP2', manufacturer: 'Polymaker', material_code: 'PETG_BASIC_HF', colour_name: 'Forest Green', remaining_g: 1000, swatch_hex: '#1E5B3A' },
          ],
        }),
      },
      env,
    );
    expect(previewRes.status).toBe(200);
    const prev = (await previewRes.json()) as { duplicateCount: number; validCount: number };
    expect(prev.validCount).toBe(3);
    expect(prev.duplicateCount).toBe(1);

    const commitRes = await app.request(
      'http://127.0.0.1:8787/api/admin/inventory/import/commit',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          duplicateStrategy: 'skip',
          createMissingProducts: true,
          rows: [
            { spool_code: 'SP-IMP1', manufacturer: 'Bambu Lab', material_code: 'PLA_BASIC', colour_name: 'White', remaining_g: 800, location: 'storage_shelf' },
            { spool_code: 'SP-IMP1', manufacturer: 'Bambu Lab', material_code: 'PLA_BASIC', colour_name: 'White', remaining_g: 500, location: 'storage_shelf' },
            { spool_code: 'SP-IMP2', manufacturer: 'Polymaker', material_code: 'PETG_BASIC_HF', colour_name: 'Forest Green', remaining_g: 1000, swatch_hex: '#1E5B3A' },
          ],
        }),
      },
      env,
    );
    expect(commitRes.status).toBe(200);
    expect(await commitRes.json()).toMatchObject({ created: 2, skipped: 1, updated: 0 });
  });
});
