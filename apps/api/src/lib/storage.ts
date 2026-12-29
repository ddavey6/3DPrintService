import type { Env } from '../types.ts';

export type StorageProviderName = 'google_drive' | 'local_d1';

export interface StorageUploadInput {
  fileIdHint?: number;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  quoteNumber: string;
  sha256Hex: string;
}

export interface StorageUploadResult {
  storageProvider: StorageProviderName;
  storageKey: string;
}

export interface FileStorageAdapter {
  readonly provider: StorageProviderName;
  upload(input: StorageUploadInput): Promise<StorageUploadResult>;
  download(storageKey: string): Promise<Uint8Array | null>;
  delete(storageKey: string): Promise<void>;
}

const LOCAL_CHUNK_SIZE_BYTES = 384 * 1024; // ~512 KB base64 per row, safely below D1's 1 MB row cap

function bytesToBase64(bytes: Uint8Array): string {
  // Encode in chunks to avoid call-stack limits on large Uint8Arrays
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface GoogleDriveConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  folderId: string;
  fetchImpl?: typeof fetch;
}

/**
 * Pure fetch-based Google Drive REST v3 adapter (zero Node SDKs — Workers compatible).
 * Uses OAuth2 refresh token + resumable upload so 25 MB customer files never touch paid R2.
 */
export class GoogleDriveStorageAdapter implements FileStorageAdapter {
  readonly provider = 'google_drive' as const;
  private readonly cfg: GoogleDriveConfig;
  private readonly fetchFn: typeof fetch;
  private cachedToken: { token: string; expiresAtMs: number } | null = null;

  constructor(config: GoogleDriveConfig) {
    this.cfg = config;
    this.fetchFn = config.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.cachedToken && this.cachedToken.expiresAtMs > now + 60_000) {
      return this.cachedToken.token;
    }

    const body = new URLSearchParams({
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
      refresh_token: this.cfg.refreshToken,
      grant_type: 'refresh_token',
    });

    const resp = await this.fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!resp.ok) {
      throw new Error(`Google Drive OAuth token refresh failed (${resp.status}).`);
    }

    const json = (await resp.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) {
      throw new Error('Google Drive OAuth response did not include an access token.');
    }

    const ttlMs = (Number(json.expires_in) || 3600) * 1000;
    this.cachedToken = { token: json.access_token, expiresAtMs: now + ttlMs };
    return json.access_token;
  }

  async upload(input: StorageUploadInput): Promise<StorageUploadResult> {
    const token = await this.getAccessToken();
    const metadata = {
      name: `${input.quoteNumber}_${input.filename}`,
      parents: [this.cfg.folderId],
      appProperties: {
        quoteNumber: input.quoteNumber,
        sha256: input.sha256Hex,
        app: 'cv3dp',
      },
    };

    const initResp = await this.fetchFn(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': input.mimeType || 'application/octet-stream',
          'X-Upload-Content-Length': String(input.bytes.byteLength),
        },
        body: JSON.stringify(metadata),
      },
    );

    if (!initResp.ok) {
      throw new Error(`Google Drive resumable upload init failed (${initResp.status}).`);
    }

    const uploadUrl = initResp.headers.get('location');
    if (!uploadUrl) {
      throw new Error('Google Drive resumable upload did not return a Location URL.');
    }

    const uploadBuf = new Uint8Array(new ArrayBuffer(input.bytes.byteLength));
    uploadBuf.set(input.bytes);

    const putResp = await this.fetchFn(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': input.mimeType || 'application/octet-stream',
        'Content-Length': String(uploadBuf.byteLength),
      },
      body: uploadBuf,
    });

    if (!putResp.ok) {
      throw new Error(`Google Drive file upload failed (${putResp.status}).`);
    }

    const created = (await putResp.json()) as { id?: string };
    if (!created.id) {
      throw new Error('Google Drive upload response did not include a file ID.');
    }

    return {
      storageProvider: 'google_drive',
      storageKey: created.id,
    };
  }

  async download(storageKey: string): Promise<Uint8Array | null> {
    const token = await this.getAccessToken();
    const resp = await this.fetchFn(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(storageKey)}?alt=media`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (resp.status === 404) return null;
    if (!resp.ok) {
      throw new Error(`Google Drive download failed (${resp.status}).`);
    }
    return new Uint8Array(await resp.arrayBuffer());
  }

  async delete(storageKey: string): Promise<void> {
    const token = await this.getAccessToken();
    const resp = await this.fetchFn(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(storageKey)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (resp.status === 404) return;
    if (!resp.ok) {
      throw new Error(`Google Drive delete failed (${resp.status}).`);
    }
  }
}

/**
 * Local development & Vitest chunked D1 fallback ONLY.
 * Never enabled in staging/production so D1 stays small and free-tier safe.
 */
export class LocalD1ChunkedStorageAdapter implements FileStorageAdapter {
  readonly provider = 'local_d1' as const;
  private readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  async upload(input: StorageUploadInput): Promise<StorageUploadResult> {
    const fileId = input.fileIdHint;
    if (!fileId || !Number.isInteger(fileId) || fileId <= 0) {
      throw new Error('LocalD1ChunkedStorageAdapter requires a valid quote_files.id hint.');
    }
    const statements: D1PreparedStatement[] = [];
    let chunkIndex = 0;
    for (let offset = 0; offset < input.bytes.byteLength; offset += LOCAL_CHUNK_SIZE_BYTES) {
      const slice = input.bytes.subarray(offset, Math.min(offset + LOCAL_CHUNK_SIZE_BYTES, input.bytes.byteLength));
      const b64 = bytesToBase64(slice);
      statements.push(
        this.db
          .prepare(
            `INSERT INTO quote_file_chunks (file_id, chunk_index, data_base64)
             VALUES (?1, ?2, ?3)`,
          )
          .bind(fileId, chunkIndex, b64),
      );
      chunkIndex += 1;
    }

    // Batch in groups of 10 statements to keep local SQLite/D1 statements lightweight
    for (let i = 0; i < statements.length; i += 10) {
      await this.db.batch(statements.slice(i, i + 10));
    }

    return {
      storageProvider: 'local_d1',
      storageKey: `local_d1:${fileId}`,
    };
  }

  async download(storageKey: string): Promise<Uint8Array | null> {
    const fileId = Number(storageKey.replace(/^local_d1:/, ''));
    if (!Number.isInteger(fileId) || fileId <= 0) return null;

    const rows = await this.db
      .prepare(
        `SELECT data_base64 FROM quote_file_chunks WHERE file_id = ?1 ORDER BY chunk_index ASC`,
      )
      .bind(fileId)
      .all<{ data_base64: string }>();

    const chunks = rows.results ?? [];
    if (chunks.length === 0) return null;

    const decoded = chunks.map((r) => base64ToBytes(r.data_base64));
    const totalLen = decoded.reduce((acc, c) => acc + c.byteLength, 0);
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of decoded) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  async delete(storageKey: string): Promise<void> {
    const fileId = Number(storageKey.replace(/^local_d1:/, ''));
    if (!Number.isInteger(fileId) || fileId <= 0) return;
    await this.db.prepare('DELETE FROM quote_file_chunks WHERE file_id = ?1').bind(fileId).run();
  }
}

export function resolveFileStorage(env: Env): FileStorageAdapter | null {
  const clientId = env.GOOGLE_DRIVE_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() ?? '';
  const refreshToken = env.GOOGLE_DRIVE_REFRESH_TOKEN?.trim() ?? '';
  const folderId = env.GOOGLE_DRIVE_FOLDER_ID?.trim() ?? '';

  if (clientId && clientSecret && refreshToken && folderId) {
    return new GoogleDriveStorageAdapter({ clientId, clientSecret, refreshToken, folderId });
  }

  if (env.ENVIRONMENT === 'local') {
    return new LocalD1ChunkedStorageAdapter(env.DB);
  }

  return null;
}
