/**
 * Zero-dependency Web Push sender for Cloudflare Workers & Node 22.
 * Implements RFC 8292 (VAPID ES256) and RFC 8291 / RFC 8188 (aes128gcm payload encryption)
 * using only the standard Web Crypto API (`crypto.subtle`).
 */

export interface WebPushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushVapidConfig {
  publicKey: string; // 65-byte uncompressed P-256 public key (base64url)
  privateKey: string; // 32-byte P-256 private scalar d (base64url)
  subject: string; // mailto:... or https://...
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
}

export interface WebPushSendResult {
  ok: boolean;
  status: number;
  gone: boolean;
  error?: string;
}

const textEncoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(str: string): Uint8Array {
  const clean = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, toArrayBuffer(data));
  return new Uint8Array(sig);
}

/**
 * Validates that a browser push subscription endpoint is a safe public HTTPS URL.
 */
export function isValidPushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.startsWith('[') ||
      host === '0.0.0.0'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isValidVapidConfig(config: Partial<WebPushVapidConfig>): config is WebPushVapidConfig {
  if (!config.publicKey?.trim() || !config.privateKey?.trim()) return false;
  try {
    const pub = base64UrlDecode(config.publicKey);
    const priv = base64UrlDecode(config.privateKey);
    return pub.length === 65 && pub[0] === 0x04 && priv.length === 32;
  } catch {
    return false;
  }
}

/**
 * Builds an RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<pub>`).
 */
export async function buildVapidAuthHeader(
  endpoint: string,
  vapid: WebPushVapidConfig,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const origin = new URL(endpoint).origin;
  const pubBytes = base64UrlDecode(vapid.publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY must be a 65-byte uncompressed P-256 public key (base64url).');
  }
  const privBytes = base64UrlDecode(vapid.privateKey);
  if (privBytes.length !== 32) {
    throw new Error('VAPID_PRIVATE_KEY must be a 32-byte P-256 private scalar (base64url).');
  }

  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));
  const d = base64UrlEncode(privBytes);

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d, ext: false },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const subject =
    vapid.subject.startsWith('mailto:') || vapid.subject.startsWith('https://')
      ? vapid.subject
      : 'mailto:admin@comoxvalley3d.local';

  const headerB64 = base64UrlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = base64UrlEncode(
    textEncoder.encode(
      JSON.stringify({
        aud: origin,
        exp: nowSec + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      toArrayBuffer(textEncoder.encode(signingInput)),
    ),
  );

  const jwt = `${signingInput}.${base64UrlEncode(signature)}`;
  return `vapid t=${jwt}, k=${vapid.publicKey.trim()}`;
}

/**
 * Encrypts a UTF-8 JSON payload per RFC 8291 (aes128gcm) for a browser PushSubscription.
 */
export async function encryptWebPushPayload(
  payloadText: string,
  subscription: Pick<WebPushSubscriptionRecord, 'p256dh' | 'auth'>,
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlDecode(subscription.p256dh);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh key.');
  }
  const authSecret = base64UrlDecode(subscription.auth);
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscriber auth secret.');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256),
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));

  // RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, L=32)
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes,
    new Uint8Array([0x01]),
  );
  const ikm = await hmacSha256(prkKey, keyInfo);

  // RFC 8291 Section 3.4: CEK (16B) & NONCE (12B)
  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(prk, concatBytes(textEncoder.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01])))
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(prk, concatBytes(textEncoder.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01])))
  ).slice(0, 12);

  // RFC 8188 plaintext record with final delimiter 0x02
  const plaintext = concatBytes(textEncoder.encode(payloadText), new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey('raw', toArrayBuffer(cek), { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
      aesKey,
      toArrayBuffer(plaintext),
    ),
  );

  // RFC 8188 aes128gcm header: salt (16) || rs (4, BE=4096) || idlen (1, =65) || as_pub (65)
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  const rsView = new DataView(header.buffer, 16, 4);
  rsView.setUint32(0, 4096, false);
  header[20] = 65;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

export async function sendWebPushNotification(params: {
  subscription: WebPushSubscriptionRecord;
  payload: WebPushPayload;
  vapid: WebPushVapidConfig;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  ttlSeconds?: number;
  fetchFn?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}): Promise<WebPushSendResult> {
  if (!isValidPushEndpoint(params.subscription.endpoint)) {
    return { ok: false, status: 400, gone: false, error: 'Invalid push endpoint URL.' };
  }

  const doFetch = params.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  try {
    const [authHeader, encryptedBody] = await Promise.all([
      buildVapidAuthHeader(params.subscription.endpoint, params.vapid),
      encryptWebPushPayload(JSON.stringify(params.payload), params.subscription),
    ]);

    const res = await doFetch(params.subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        TTL: String(params.ttlSeconds ?? 86400),
        Urgency: params.urgency ?? 'high',
      },
      body: toArrayBuffer(encryptedBody),
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      return { ok: true, status: res.status, gone: false };
    }

    const errText = await res.text().catch(() => '');
    const gone = res.status === 404 || res.status === 410;
    return {
      ok: false,
      status: res.status,
      gone,
      error: `Web Push HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`.trim(),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      gone: false,
      error: err instanceof Error ? err.message.slice(0, 180) : 'Web Push request failed.',
    };
  }
}
