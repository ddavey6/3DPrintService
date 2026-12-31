import {
  BACKUP_EXPORT_TABLES,
  BACKUP_SCHEMA_VERSION,
  validateBackupSnapshotStructure,
  type BackupExportTableName,
} from '@cv3dp/core';
import { Hono } from 'hono';
import type { HonoEnv } from '../types.ts';
import { sha256Hex } from '../lib/crypto.ts';
import { BREVO_DAILY_SOFT_CAP, BREVO_FREE_DAILY_LIMIT, getBrevoSentTodayCount } from '../lib/notifications.ts';
import { checkRateLimit } from '../lib/rate-limit.ts';
import { writeAuditLog } from '../lib/seed.ts';
import { resolveFileStorage } from '../lib/storage.ts';

export const backupRoutes = new Hono<HonoEnv>();

const MAX_VERIFY_BODY_BYTES = 5 * 1024 * 1024; // 5 MB safety limit

/**
 * Explicit SQL SELECT list per exported table.
 * Never exports `admin_users`, `admin_sessions`, `bridge_tokens`, `rate_limit_buckets`,
 * `quote_file_chunks`, or quote secret token columns (`public_token_hash`, `public_token_enc`).
 */
const EXPORT_QUERIES: Record<BackupExportTableName, string> = {
  business_settings:
    'SELECT id, settings_json, updated_by_user_id, updated_at FROM business_settings ORDER BY id ASC',
  pricing_rule_versions:
    'SELECT id, version_number, rules_json, notes, created_by_user_id, created_at FROM pricing_rule_versions ORDER BY id ASC',
  promo_codes: 'SELECT * FROM promo_codes ORDER BY id ASC',
  printers: 'SELECT * FROM printers ORDER BY id ASC',
  filament_products: 'SELECT * FROM filament_products ORDER BY id ASC',
  spools: 'SELECT * FROM spools ORDER BY id ASC',
  spool_adjustments: 'SELECT * FROM spool_adjustments ORDER BY id ASC',
  spool_reservations: 'SELECT * FROM spool_reservations ORDER BY id ASC',
  quotes: `SELECT id, quote_number, status, customer_name, customer_email, customer_phone,
                  external_model_url, model_repository, model_description, materials_json,
                  quantity, dimensions_scale, intended_use, quality_requirement, notes,
                  is_rush, known_grams, known_print_minutes, pricing_version_id,
                  pricing_snapshot_json, promo_code, promo_snapshot_json,
                  estimate_json, estimated_total_cents,
                  estimated_deposit_cents, reviewed_input_json, approved_quote_json,
                  approved_total_cents, approved_deposit_cents, approved_at,
                  quote_expires_at, accepted_at, deposit_confirmed_at,
                  production_started_at, ready_for_pickup_at, pickup_scheduled_at,
                  pickup_deadline_at, pickup_notes, completed_at, cancelled_at,
                  cancellation_reason, filament_supplier_eta, bc_supply_date,
                  assigned_printer_id, acceptance_snapshot_json,
                  ip_rights_confirmed, policy_accepted, consent_recorded_at,
                  admin_notes, created_at, updated_at
           FROM quotes ORDER BY id ASC`,
  quote_events: 'SELECT * FROM quote_events ORDER BY id ASC',
  quote_files: `SELECT id, quote_id, original_filename, sanitized_filename, file_ext, file_kind,
                       mime_type, size_bytes, sha256_hex, storage_provider, storage_key,
                       dimensions_json, metadata_json, expires_at, deleted_at, created_at
                FROM quote_files ORDER BY id ASC`,
  payments: 'SELECT * FROM payments ORDER BY id ASC',
  notification_logs: 'SELECT * FROM notification_logs ORDER BY id ASC',
  print_jobs: 'SELECT * FROM print_jobs ORDER BY id ASC',
  expenses: 'SELECT * FROM expenses ORDER BY id ASC',
  maintenance_logs: 'SELECT * FROM maintenance_logs ORDER BY id ASC',
  labour_logs: 'SELECT * FROM labour_logs ORDER BY id ASC',
  audit_logs: 'SELECT * FROM audit_logs ORDER BY id ASC',
};

backupRoutes.get('/security/status', async (c) => {
  const nowIso = new Date().toISOString();
  const storage = resolveFileStorage(c.env);
  const turnstileSiteKey = c.env.TURNSTILE_SITE_KEY?.trim() ?? '';
  const turnstileBypass =
    c.env.ENVIRONMENT === 'local' && c.env.TURNSTILE_BYPASS_LOCAL === 'true';
  const sessionSecretConfigured = (c.env.SESSION_SECRET?.trim() ?? '').length >= 24;
  const brevoConfigured = Boolean(
    c.env.BREVO_API_KEY?.trim() && c.env.BREVO_SENDER_EMAIL?.trim(),
  );
  const ntfyConfigured = Boolean(c.env.NTFY_TOPIC?.trim());

  const [brevoSentToday, sessionRow, expiredFilesRow, lastBackupRow, ...countRows] =
    await Promise.all([
      getBrevoSentTodayCount(c.env.DB),
      c.env.DB.prepare('SELECT COUNT(*) as cnt FROM admin_sessions WHERE expires_at > ?1')
        .bind(nowIso)
        .first<{ cnt: number }>(),
      c.env.DB.prepare(
        'SELECT COUNT(*) as cnt FROM quote_files WHERE deleted_at IS NULL AND expires_at <= ?1',
      )
        .bind(nowIso)
        .first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT created_at FROM audit_logs WHERE action = 'backup_exported' ORDER BY id DESC LIMIT 1`,
      ).first<{ created_at: string }>(),
      ...BACKUP_EXPORT_TABLES.map((t) =>
        c.env.DB.prepare(`SELECT COUNT(*) as cnt FROM ${t}`).first<{ cnt: number }>(),
      ),
    ]);

  const tableRowCounts: Record<string, number> = {};
  BACKUP_EXPORT_TABLES.forEach((name, idx) => {
    tableRowCounts[name] = Number(countRows[idx]?.cnt ?? 0);
  });

  return c.json({
    environment: c.env.ENVIRONMENT ?? 'unknown',
    storageProvider: storage?.provider ?? 'unconfigured',
    turnstileEnabled: Boolean(turnstileSiteKey) && !turnstileBypass,
    turnstileBypassActive: turnstileBypass,
    brevoConfigured,
    brevoSentToday,
    brevoDailyLimit: BREVO_FREE_DAILY_LIMIT,
    brevoSoftCap: BREVO_DAILY_SOFT_CAP,
    ntfyConfigured,
    sessionSecretConfigured,
    activeAdminSessions: Number(sessionRow?.cnt ?? 0),
    expiredFileCount: Number(expiredFilesRow?.cnt ?? 0),
    lastBackupExportAt: lastBackupRow?.created_at ?? null,
    tableRowCounts,
    zeroBillingSafeguards: [
      { id: 'cloudflare_free', label: 'Cloudflare Workers + D1 Free plan (hard limits, no R2)', active: true },
      { id: 'google_drive', label: '5 TB Google Drive adapter (no paid object storage)', active: true },
      { id: 'brevo_cap', label: `Brevo email hard soft-cap at ${BREVO_DAILY_SOFT_CAP}/${BREVO_FREE_DAILY_LIMIT} per day`, active: true },
      { id: 'ntfy_free', label: 'ntfy.sh free push alerts ($0/mo, no credit card)', active: true },
      { id: 'no_paid_ai', label: 'Local Tesseract.js OCR & Three.js preview ($0 API cost)', active: true },
    ],
  });
});

backupRoutes.get('/backup/export', async (c) => {
  const user = c.get('adminUser')!;
  const rl = await checkRateLimit(c.env.DB, `backup_export:${user.id}`, 10, 3600);
  if (!rl.allowed) {
    return c.json({ error: 'Backup export rate limit reached (10/hour). Please try again later.' }, 429);
  }

  const tables: Record<string, Array<Record<string, unknown>>> = {};
  const tableCounts: Record<string, number> = {};

  for (const name of BACKUP_EXPORT_TABLES) {
    const res = await c.env.DB.prepare(EXPORT_QUERIES[name]).all<Record<string, unknown>>();
    const rows = res.results ?? [];
    tables[name] = rows;
    tableCounts[name] = rows.length;
  }

  const checksumSha256 = await sha256Hex(JSON.stringify(tables));
  const exportedAt = new Date().toISOString();
  const dateStamp = exportedAt.slice(0, 10);

  const payload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    environment: c.env.ENVIRONMENT ?? 'unknown',
    checksumSha256,
    tables,
  };

  await writeAuditLog(c.env.DB, {
    actorType: 'admin',
    actorId: user.id,
    action: 'backup_exported',
    entityType: 'backup',
    entityId: dateStamp,
    details: {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      checksumPrefix: checksumSha256.slice(0, 12),
      tableCounts,
    },
  });

  const body = JSON.stringify(payload, null, 2);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="cv3dp-backup-${dateStamp}.json"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

backupRoutes.post('/backup/verify', async (c) => {
  const rawText = await c.req.text();
  if (rawText.length > MAX_VERIFY_BODY_BYTES) {
    return c.json({ error: 'Backup file exceeds 5 MB verification limit.' }, 413);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return c.json({ error: 'Invalid JSON file.' }, 400);
  }

  const candidate =
    parsedJson && typeof parsedJson === 'object' && 'snapshot' in (parsedJson as Record<string, unknown>)
      ? (parsedJson as { snapshot: unknown }).snapshot
      : parsedJson;

  const structure = validateBackupSnapshotStructure(candidate);
  if (!structure.valid || !candidate || typeof candidate !== 'object') {
    return c.json(
      {
        valid: false,
        checksumMatch: false,
        schemaVersion: structure.schemaVersion ?? null,
        exportedAt: structure.exportedAt ?? null,
        tableCounts: structure.tableCounts,
        missingTables: structure.missingTables,
        unexpectedSecretsFound: structure.unexpectedSecretsFound,
        warnings: structure.error ? [structure.error] : ['Invalid backup snapshot.'],
      },
      400,
    );
  }

  const snap = candidate as { tables: Record<string, unknown>; checksumSha256: string };
  const recomputed = await sha256Hex(JSON.stringify(snap.tables));
  const checksumMatch = recomputed.toLowerCase() === snap.checksumSha256.toLowerCase();

  return c.json({
    valid: true,
    checksumMatch,
    schemaVersion: structure.schemaVersion,
    exportedAt: structure.exportedAt,
    checksumSha256: recomputed,
    tableCounts: structure.tableCounts,
    missingTables: structure.missingTables,
    unexpectedSecretsFound: structure.unexpectedSecretsFound,
    warnings: checksumMatch
      ? []
      : ['SHA-256 checksum does not match file contents — this backup may have been modified or corrupted.'],
  });
});
