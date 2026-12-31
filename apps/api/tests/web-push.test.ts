import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import {
  base64UrlDecode,
  base64UrlEncode,
  buildVapidAuthHeader,
  encryptWebPushPayload,
  isValidPushEndpoint,
} from '../src/lib/web-push.ts';
import type { Env } from '../src/types.ts';
import { createMemoryD1 } from './d1-memory.ts';

async function generateP256KeypairB64() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return {
    publicKeyB64: base64UrlEncode(pubRaw),
    privateKeyB64: privJwk.d!,
    keyPair: kp,
  };
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      key,
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
    ),
  );
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const c of chunks) len += c.length;
  const out = new Uint8Array(len);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Independent RFC 8291 / RFC 8188 aes128gcm decryptor to prove our encryption matches the spec.
 */
async function decryptAes128Gcm(
  encrypted: Uint8Array,
  uaKeyPair: CryptoKeyPair,
  authSecret: Uint8Array,
): Promise<string> {
  const salt = encrypted.slice(0, 16);
  const idlen = encrypted[20]!;
  expect(idlen).toBe(65);
  const asPublicBytes = encrypted.slice(21, 21 + idlen);
  const ciphertext = encrypted.slice(21 + idlen);

  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeyPair.publicKey));
  const asPublicKey = await crypto.subtle.importKey(
    'raw',
    asPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, uaKeyPair.privateKey, 256),
  );

  const enc = new TextEncoder();
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const ikm = await hmacSha256(
    prkKey,
    concatBytes(enc.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes, new Uint8Array([0x01])),
  );
  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(prk, concatBytes(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01])))
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(prk, concatBytes(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01])))
  ).slice(0, 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const plainBuf = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext),
  );
  // Strip trailing RFC 8188 delimiter (0x02)
  expect(plainBuf[plainBuf.length - 1]).toBe(0x02);
  return new TextDecoder().decode(plainBuf.slice(0, -1));
}

describe('Native Web Push (RFC 8291/8292) & Admin Subscription API', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates public HTTPS push endpoints and rejects local/private SSRF targets', () => {
    expect(isValidPushEndpoint('https://web.push.apple.com/Q123abc')).toBe(true);
    expect(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isValidPushEndpoint('http://web.push.apple.com/Q123abc')).toBe(false);
    expect(isValidPushEndpoint('https://localhost/push')).toBe(false);
    expect(isValidPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isValidPushEndpoint('https://192.168.1.50/push')).toBe(false);
    expect(isValidPushEndpoint('https://10.0.0.5/push')).toBe(false);
  });

  it('produces valid ES256 VAPID JWTs and RFC 8291 aes128gcm ciphertexts that decrypt cleanly', async () => {
    const vapidKp = await generateP256KeypairB64();
    const uaKp = await generateP256KeypairB64();
    const authBytes = crypto.getRandomValues(new Uint8Array(16));

    const header = await buildVapidAuthHeader('https://web.push.apple.com/test-sub', {
      publicKey: vapidKp.publicKeyB64,
      privateKey: vapidKp.privateKeyB64,
      subject: 'https://cv3dp-api-staging.ddavey6.workers.dev',
    });
    expect(header.startsWith('vapid t=')).toBe(true);
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).toBeTruthy();
    const [, jwt, keyParam] = match!;
    expect(keyParam).toBe(vapidKp.publicKeyB64);

    const [hB64, pB64, sB64] = jwt!.split('.');
    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(pB64!))) as {
      aud: string;
      sub: string;
      exp: number;
    };
    expect(claims.aud).toBe('https://web.push.apple.com');
    expect(claims.sub).toBe('https://cv3dp-api-staging.ddavey6.workers.dev');

    const verifyPubKey = await crypto.subtle.importKey(
      'raw',
      base64UrlDecode(vapidKp.publicKeyB64) as BufferSource,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const sigValid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyPubKey,
      base64UrlDecode(sB64!) as BufferSource,
      new TextEncoder().encode(`${hB64}.${pB64}`),
    );
    expect(sigValid).toBe(true);

    const samplePayload = JSON.stringify({
      title: 'New Quote CV-2026-0001',
      body: 'Alex submitted a 3D print quote.',
      url: '/admin/quotes',
    });
    const encrypted = await encryptWebPushPayload(samplePayload, {
      p256dh: uaKp.publicKeyB64,
      auth: base64UrlEncode(authBytes),
    });
    const decrypted = await decryptAes128Gcm(encrypted, uaKp.keyPair, authBytes);
    expect(decrypted).toBe(samplePayload);
  });

  it('subscribes admin device, dispatches encrypted Web Push, prunes 410 Gone, and excludes keys from backups', async () => {
    const vapidKp = await generateP256KeypairB64();
    const uaKp = await generateP256KeypairB64();
    const authB64 = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));

    const app = createApp();
    const env: Env = {
      DB: createMemoryD1(),
      ENVIRONMENT: 'local',
      PUBLIC_BASE_URL: 'https://test.cv3dp.local',
      TURNSTILE_BYPASS_LOCAL: 'true',
      SESSION_SECRET: 'test-session-secret-web-push-1234567890',
      ADMIN_BOOTSTRAP_EMAIL: 'owner@example.invalid',
      ADMIN_BOOTSTRAP_PASSWORD: 'TestOwnerPassword!2026',
      VAPID_PUBLIC_KEY: vapidKp.publicKeyB64,
      VAPID_PRIVATE_KEY: vapidKp.privateKeyB64,
      VAPID_SUBJECT: 'https://test.cv3dp.local',
    };

    const loginRes = await app.request(
      'https://test.cv3dp.local/api/admin/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: env.ADMIN_BOOTSTRAP_EMAIL, password: env.ADMIN_BOOTSTRAP_PASSWORD }),
      },
      env,
    );
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';

    // 1. Register iPhone push subscription
    const subRes = await app.request(
      'https://test.cv3dp.local/api/admin/notifications/push-subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          endpoint: 'https://web.push.apple.com/device-abc-123',
          keys: { p256dh: uaKp.publicKeyB64, auth: authB64 },
          deviceLabel: 'Dan iPhone',
        }),
      },
      env,
    );
    expect(subRes.status).toBe(201);
    const subJson = (await subRes.json()) as { id: number; deviceLabel: string };
    expect(subJson.deviceLabel).toBe('Dan iPhone');

    // 2. GET /notifications lists device without leaking p256dh/auth
    const listRes = await app.request(
      'https://test.cv3dp.local/api/admin/notifications',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(uaKp.publicKeyB64);
    expect(listText).not.toContain(authB64);
    const listJson = JSON.parse(listText) as {
      providers: { webPushConfigured: boolean; webPushDeviceCount: number; webPushPublicKey: string };
      pushDevices: Array<{ id: number; deviceLabel: string; endpointHost: string }>;
    };
    expect(listJson.providers.webPushConfigured).toBe(true);
    expect(listJson.providers.webPushDeviceCount).toBe(1);
    expect(listJson.providers.webPushPublicKey).toBe(vapidKp.publicKeyB64);
    expect(listJson.pushDevices[0]?.endpointHost).toBe('web.push.apple.com');

    // 3. Send test push -> intercepts encrypted POST to Apple Push
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 201 }));

    const testRes = await app.request(
      'https://test.cv3dp.local/api/admin/notifications/test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ channel: 'push' }),
      },
      env,
    );
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as { results: { push: { status: string } } };
    expect(testJson.results.push.status).toBe('sent');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0]!;
    expect(calledUrl).toBe('https://web.push.apple.com/device-abc-123');
    const hdrs = calledInit?.headers as Record<string, string>;
    expect(hdrs['Content-Encoding']).toBe('aes128gcm');
    expect(hdrs.Authorization).toMatch(/^vapid t=/);

    // 4. Secret-free backup export must NOT leak admin_push_subscriptions or keys
    const backupRes = await app.request(
      'https://test.cv3dp.local/api/admin/backup/export',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(backupRes.status).toBe(200);
    const backupText = await backupRes.text();
    expect(backupText).not.toContain('admin_push_subscriptions');
    expect(backupText).not.toContain(uaKp.publicKeyB64);
    expect(backupText).not.toContain(authB64);

    // 5. HTTP 410 Gone automatically deactivates expired subscription
    fetchSpy.mockResolvedValueOnce(new Response('Expired', { status: 410 }));
    const goneRes = await app.request(
      'https://test.cv3dp.local/api/admin/notifications/test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ channel: 'push' }),
      },
      env,
    );
    const goneJson = (await goneRes.json()) as { results: { push: { status: string } } };
    expect(goneJson.results.push.status).toBe('failed');
    const subRow = await env.DB.prepare('SELECT is_active FROM admin_push_subscriptions WHERE id = ?1')
      .bind(subJson.id)
      .first<{ is_active: number }>();
    expect(subRow?.is_active).toBe(0);
  });
});
