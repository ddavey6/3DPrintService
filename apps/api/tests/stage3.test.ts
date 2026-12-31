import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { sha256HexBytes } from '../src/lib/crypto.ts';
import { GoogleDriveStorageAdapter } from '../src/lib/storage.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

function makeTestEnv(): Env {
  return {
    DB: createMemoryD1(),
    ENVIRONMENT: 'local',
    PUBLIC_BASE_URL: 'https://test.cv3dp.local',
    TURNSTILE_BYPASS_LOCAL: 'true',
    SESSION_SECRET: 'test-session-secret-stage3-1234567890',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@example.invalid',
    ADMIN_BOOTSTRAP_PASSWORD: 'TestOwnerPassword!2026',
  };
}

function toArrayBuf(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  out.set(bytes);
  return out;
}

function makeBinaryStlCube(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(84 + 12 * 50));
  bytes.set(strToU8('CV3DP Stage 3 Test Cube STL'), 0);
  new DataView(bytes.buffer).setUint32(80, 12, true);
  return bytes;
}

function makeSliced3mf(): Uint8Array<ArrayBuffer> {
  return toArrayBuf(
    zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      '3D/3dmodel.model': strToU8('<model unit="millimeter"/>'),
      'Metadata/slice_info.config': strToU8(`<config><plate>
        <metadata key="index" value="1"/>
        <metadata key="prediction" value="10800"/>
        <metadata key="weight" value="100"/>
        <filament id="1" type="PLA" color="#161616" used_g="100"/>
      </plate></config>`),
      'Metadata/project_settings.config': strToU8(
        JSON.stringify({
          printer_model: 'Bambu Lab X2D',
          filament_type: ['PLA'],
          filament_settings_id: ['Bambu PLA Basic'],
          filament_colour: ['#161616FF'],
        }),
      ),
    }),
  );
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

describe('CV3DP Stage 3 API — uploads, workbench, approval & Google Drive adapter', () => {
  it('validates uploads, enforces private downloads, checks live stock, blocks underpriced procurement, locks pricing, and accepts quotes without leaking pickup address', async () => {
    const app = createApp();
    const env = makeTestEnv();

    // 1. Public config enables direct file uploads in local/test mode
    const cfgResp = await app.request('https://test.cv3dp.local/api/public/config', {}, env);
    expect(cfgResp.status).toBe(200);
    const cfg = (await cfgResp.json()) as { features: { directFileUploadsEnabled: boolean; storageProvider: string } };
    expect(cfg.features.directFileUploadsEnabled).toBe(true);
    expect(cfg.features.storageProvider).toBe('local_d1');

    // 2. Submit quote request relying solely on file upload (no URL, no description)
    const createResp = await app.request(
      'https://test.cv3dp.local/api/public/quotes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Jordan Lee',
          customerEmail: 'jordan@example.invalid',
          hasPendingFiles: true,
          materials: [{ materialCode: 'PLA_BASIC', colourName: 'Galaxy Purple' }],
          quantity: 1,
          ipRightsConfirmed: true,
          policyAccepted: true,
        }),
      },
      env,
    );
    expect(createResp.status).toBe(201);
    const created = (await createResp.json()) as { trackingToken: string; quoteNumber: string };

    // 3. Reject wrong token upload (404)
    const badTokenForm = new FormData();
    badTokenForm.append('file', new File([makeBinaryStlCube()], 'cube.stl', { type: 'model/stl' }));
    const badTokenResp = await app.request(
      'https://test.cv3dp.local/api/public/quotes/invalid-token-000000000000000000000/files',
      { method: 'POST', body: badTokenForm },
      env,
    );
    expect(badTokenResp.status).toBe(404);

    // 4. Reject disguised EXE & HTML & ZIP path traversal (400)
    const exeForm = new FormData();
    exeForm.append('file', new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x00])], 'evil.stl'));
    expect(
      (await app.request(`https://test.cv3dp.local/api/public/quotes/${created.trackingToken}/files`, { method: 'POST', body: exeForm }, env)).status,
    ).toBe(400);

    const htmlForm = new FormData();
    htmlForm.append('file', new File([toArrayBuf(strToU8('<html><script>alert(1)</script></html>'))], 'bad.obj'));
    expect(
      (await app.request(`https://test.cv3dp.local/api/public/quotes/${created.trackingToken}/files`, { method: 'POST', body: htmlForm }, env)).status,
    ).toBe(400);

    const zipTrav = toArrayBuf(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), '../evil.txt': strToU8('x') }));
    const travForm = new FormData();
    travForm.append('file', new File([zipTrav], 'bad.3mf'));
    expect(
      (await app.request(`https://test.cv3dp.local/api/public/quotes/${created.trackingToken}/files`, { method: 'POST', body: travForm }, env)).status,
    ).toBe(400);

    // 5. Upload valid STL + valid sliced 3MF
    const stlBytes = makeBinaryStlCube();
    const stlHash = await sha256HexBytes(stlBytes);
    const stlForm = new FormData();
    stlForm.append('file', new File([stlBytes], 'bracket.stl', { type: 'model/stl' }));
    stlForm.append('dimensionsJson', JSON.stringify({ xMm: 60, yMm: 40, zMm: 25, triangleCount: 12 }));
    const stlUploadResp = await app.request(
      `https://test.cv3dp.local/api/public/quotes/${created.trackingToken}/files`,
      { method: 'POST', body: stlForm },
      env,
    );
    expect(stlUploadResp.status).toBe(201);
    const stlUploadJson = (await stlUploadResp.json()) as { file: Record<string, unknown> };
    expect(stlUploadJson.file.storageKey).toBeUndefined();
    expect(stlUploadJson.file.originalFilename).toBe('bracket.stl');
    const fileId = Number(stlUploadJson.file.id);

    const threemfForm = new FormData();
    threemfForm.append('file', new File([makeSliced3mf()], 'bracket.gcode.3mf'));
    expect(
      (await app.request(`https://test.cv3dp.local/api/public/quotes/${created.trackingToken}/files`, { method: 'POST', body: threemfForm }, env)).status,
    ).toBe(201);

    // 6. Public tracking returns file metadata ONLY (zero storageKey or downloadUrl)
    const pubTrack = (await (
      await app.request(`https://test.cv3dp.local/api/public/quotes/${created.trackingToken}`, {}, env)
    ).json()) as { files: Array<Record<string, unknown>>; depositInstructions: unknown };
    expect(pubTrack.files).toHaveLength(2);
    expect(pubTrack.files[0]!.storageKey).toBeUndefined();
    expect(pubTrack.depositInstructions).toBeNull();

    // 7. Unauthenticated admin file download is blocked (401)
    expect(
      (await app.request(`https://test.cv3dp.local/api/admin/quotes/1/files/${fileId}/download`, {}, env)).status,
    ).toBe(401);

    // 8. Admin sign-in, inspect detail, and verify downloaded file matches exact SHA-256
    const cookie = await loginAdmin(app, env);
    const adminList = (await (
      await app.request('https://test.cv3dp.local/api/admin/quotes', { headers: { Cookie: cookie } }, env)
    ).json()) as { quotes: Array<{ id: number }> };
    const quoteId = adminList.quotes[0]!.id;

    const dlResp = await app.request(
      `https://test.cv3dp.local/api/admin/quotes/${quoteId}/files/${fileId}/download`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(dlResp.status).toBe(200);
    expect(dlResp.headers.get('x-content-type-options')).toBe('nosniff');
    const dlBytes = new Uint8Array(await dlResp.arrayBuffer());
    expect(await sha256HexBytes(dlBytes)).toBe(stlHash);

    // 9. Recalculate with shortfall triggering special_order + test PROCUREMENT_EXCEEDS_TOTAL block on approve (409)
    const underpricedInput = {
      plates: [
        {
          name: 'Plate 1',
          copies: 1,
          quantitiesAlreadyMultiplied: true,
          printTimeMinutes: 60,
          filaments: [{ materialCode: 'PLA_BASIC', colourName: 'Galaxy Purple', totalGrams: 50 }],
        },
      ],
      specialOrders: [
        {
          label: 'Galaxy Purple Spool',
          mode: 'waived',
          spoolWeightGrams: 1000,
          spoolRetailCostCents: 3500,
          consumedGrams: 50,
          spoolsRequired: 1,
          supplierShippingCents: 1000,
          supplierTaxCents: 0,
        },
      ],
    };
    for (const action of ['recalculate', 'approve']) {
      const missingTime = await app.request(
        `https://test.cv3dp.local/api/admin/quotes/${quoteId}/${action}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ input: { plates: [{ ...underpricedInput.plates[0], printTimeMinutes: 0 }] } }) },
        env,
      );
      for (const extra of [{ materialCode: 'PLA_BASIC', totalGrams: 0 }, { materialCode: 'UNLISTED', totalGrams: 20 }]) {
        const plate = underpricedInput.plates[0]!;
        const invalid = await app.request(
          `https://test.cv3dp.local/api/admin/quotes/${quoteId}/${action}`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ input: { plates: [{ ...plate, filaments: [...plate.filaments, extra] }] } }) }, env,
        );
        expect(invalid.status).toBe(400);
      }
      expect(missingTime.status).toBe(400);
      expect(await missingTime.text()).toContain('Every plate needs');
    }
    const recalcResp = await app.request(
      `https://test.cv3dp.local/api/admin/quotes/${quoteId}/recalculate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          input: underpricedInput,
          saveAsPrepared: true,
          slicerImport: { sourceType: 'sliced_3mf', filename: 'bracket.gcode.3mf', warnings: [] },
        }),
      },
      env,
    );
    expect(recalcResp.status).toBe(200);
    const recalcJson = (await recalcResp.json()) as {
      overallStockStatus: string;
      result: { warnings: Array<{ code: string }> };
    };
    expect(recalcJson.overallStockStatus).toBe('special_order');
    expect(recalcJson.result.warnings.some((w) => w.code === 'PROCUREMENT_EXCEEDS_TOTAL')).toBe(true);

    const blockedApprove = await app.request(
      `https://test.cv3dp.local/api/admin/quotes/${quoteId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({}),
      },
      env,
    );
    expect(blockedApprove.status).toBe(409);

    // 10. Fix special order mode to unused_spool_formula and approve quote
    const approvedInput = {
      ...underpricedInput,
      specialOrders: [{ ...underpricedInput.specialOrders[0]!, mode: 'unused_spool_formula' }],
    };
    const approveResp = await app.request(
      `https://test.cv3dp.local/api/admin/quotes/${quoteId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ input: approvedInput, expiryDays: 14, publicNote: 'Includes special-order spool procurement.' }),
      },
      env,
    );
    expect(approveResp.status).toBe(200);
    const approvedJson = (await approveResp.json()) as { approvedAt: string; approvedQuote: { grandTotalCents: number; depositCents: number } };

    // 11. Bump global pricing v2 and verify locked quote total did NOT change
    const pricingRes = (await (
      await app.request('https://test.cv3dp.local/api/admin/pricing', { headers: { Cookie: cookie } }, env)
    ).json()) as { active: { rules: Record<string, unknown> } };
    const bumpedRules = { ...pricingRes.active.rules, machineHourRateCents: 9900 };
    expect(
      (
        await app.request(
          'https://test.cv3dp.local/api/admin/pricing',
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ rules: bumpedRules, notes: 'Bump v2' }),
          },
          env,
        )
      ).status,
    ).toBe(201);

    // 12. Customer accepts quote → awaiting_deposit + Interac instructions, NO private pickup address leaked
    const accept = (approvedAt = approvedJson.approvedAt) => app.request(
      `https://test.cv3dp.local/api/public/quotes/${created.trackingToken}/accept`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acceptedTerms: true, approvedAt, customerNote: 'Looks great!' }),
      },
      env,
    );
    expect((await accept('2020-01-01T00:00:00.000Z')).status).toBe(409);
    const attempts = await Promise.all([accept(), accept()]);
    expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
    const acceptResp = attempts.find(r => r.status === 200)!;
    const locked = await app.request(
      `https://test.cv3dp.local/api/admin/quotes/${quoteId}/recalculate`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ input: underpricedInput }) }, env,
    );
    expect(locked.status).toBe(409);
    const accepted = (await acceptResp.json()) as {
      status: string;
      approvedQuote: { grandTotalCents: number };
      depositInstructions: { interacEmail: string; depositCents: number; reference: string };
    };
    expect(accepted).toMatchObject({ approvedQuote: { inventoryReserveByMaterial: [], filamentLines: [] } });
    expect(JSON.stringify(accepted)).not.toContain('ipHash');
    expect(accepted.status).toBe('awaiting_deposit');
    expect(accepted.approvedQuote.grandTotalCents).toBe(approvedJson.approvedQuote.grandTotalCents);
    expect(accepted.depositInstructions.depositCents).toBe(approvedJson.approvedQuote.depositCents);
    expect(accepted.depositInstructions.reference).toBe(created.quoteNumber);
    expect(JSON.stringify(accepted)).not.toContain('Exact address shared');
  });

  it('GoogleDriveStorageAdapter performs OAuth2 refresh, resumable upload, download, and delete via Drive v3 REST', async () => {
    const calls: Array<{ url: string; method: string; auth?: string | null }> = [];
    const stored = new Map<string, Uint8Array>();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      calls.push({ url, method, auth: headers.get('authorization') });

      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'mock-access-tok', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
        expect(headers.get('authorization')).toBe('Bearer mock-access-tok');
        return new Response(null, {
          status: 200,
          headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=abc123' },
        });
      }
      if (url.includes('upload_id=abc123') && method === 'PUT') {
        const body = init?.body as Uint8Array;
        stored.set('drive-file-xyz', new Uint8Array(body));
        return new Response(JSON.stringify({ id: 'drive-file-xyz' }), { status: 200 });
      }
      if (url === 'https://www.googleapis.com/drive/v3/files/drive-file-xyz?alt=media' && method === 'GET') {
        const data = stored.get('drive-file-xyz');
        if (!data) return new Response('Not found', { status: 404 });
        return new Response(new Uint8Array(data), { status: 200 });
      }
      if (url === 'https://www.googleapis.com/drive/v3/files/drive-file-xyz' && method === 'DELETE') {
        stored.delete('drive-file-xyz');
        return new Response(null, { status: 204 });
      }
      return new Response('Unexpected URL', { status: 500 });
    };

    const adapter = new GoogleDriveStorageAdapter({
      clientId: 'cid',
      clientSecret: 'csec',
      refreshToken: 'rtok',
      folderId: 'folder-1',
      fetchImpl: mockFetch,
    });

    const sample = makeBinaryStlCube();
    const up = await adapter.upload({
      filename: 'test.stl',
      mimeType: 'model/stl',
      bytes: sample,
      quoteNumber: 'CV-2026-0001',
      sha256Hex: 'abc',
    });
    expect(up).toEqual({ storageProvider: 'google_drive', storageKey: 'drive-file-xyz' });

    const down = await adapter.download('drive-file-xyz');
    expect(down?.byteLength).toBe(sample.byteLength);

    await adapter.delete('drive-file-xyz');
    expect(await adapter.download('drive-file-xyz')).toBeNull();
    // Token refresh was cached across all operations (only called once)
    expect(calls.filter((c) => c.url === 'https://oauth2.googleapis.com/token')).toHaveLength(1);
  });
});
