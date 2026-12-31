import { z } from 'zod';

/**
 * Regex for safe numeric/currency/percentage literals that legitimately start with `-`
 * (e.g. `-25.74`, `-$25.74`, `-1,234.50`, `-128.7%`).
 */
const SAFE_NEGATIVE_NUMERIC_RE = /^-?\$?\d+(?:,\d{3})*(?:\.\d+)?%?$/;

/**
 * Leading characters interpreted as formulas by Excel, LibreOffice Calc, or Google Sheets.
 */
const FORMULA_PREFIX_RE = /^[\t\r\n ]*[=+\-@]/;

/**
 * Protects exported CSV and XLSX cells against OWASP CSV/Spreadsheet Formula Injection.
 * Safe numeric values (including negative CAD amounts & percentages) pass through unprefixed.
 */
export function sanitizeSpreadsheetCell(value: unknown): string | number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (str.length === 0) {
    return '';
  }
  if (SAFE_NEGATIVE_NUMERIC_RE.test(str.trim())) {
    return str;
  }
  if (FORMULA_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Strips CRLF, control characters, quotes, semicolons, and path separators from
 * filenames used inside HTTP `Content-Disposition` attachment headers.
 */
export function sanitizeDownloadFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/["'\\/;]/g, '_')
    .trim()
    .slice(0, 160);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'download.bin';
  }
  return cleaned;
}

export const BACKUP_SCHEMA_VERSION = 1;

export const BACKUP_EXPORT_TABLES = [
  'business_settings',
  'pricing_rule_versions',
  'promo_codes',
  'printers',
  'filament_products',
  'spools',
  'spool_adjustments',
  'spool_reservations',
  'quotes',
  'quote_events',
  'quote_files',
  'payments',
  'notification_logs',
  'print_jobs',
  'expenses',
  'maintenance_logs',
  'labour_logs',
  'audit_logs',
] as const;

export type BackupExportTableName = (typeof BACKUP_EXPORT_TABLES)[number];

/**
 * Columns that must NEVER appear inside an exported studio JSON backup.
 */
export const FORBIDDEN_BACKUP_COLUMNS = [
  'password_hash',
  'token_hash',
  'public_token_enc',
  'public_token_hash',
  'data_base64',
] as const;

export const backupVerifyPayloadSchema = z.object({
  schemaVersion: z.number().int().positive(),
  exportedAt: z.string().min(10).max(64),
  environment: z.string().max(64).optional(),
  checksumSha256: z.string().regex(/^[0-9a-f]{64}$/i, 'checksumSha256 must be a 64-char hex SHA-256 digest.'),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});

export type BackupSnapshot = z.infer<typeof backupVerifyPayloadSchema>;

export interface BackupStructureValidation {
  valid: boolean;
  error?: string;
  schemaVersion?: number;
  exportedAt?: string;
  checksumSha256?: string;
  tableCounts: Record<string, number>;
  missingTables: string[];
  unexpectedSecretsFound: string[];
}

export function validateBackupSnapshotStructure(payload: unknown): BackupStructureValidation {
  const parsed = backupVerifyPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      valid: false,
      error: 'Backup JSON does not match the expected CV3DP snapshot format.',
      tableCounts: {},
      missingTables: [],
      unexpectedSecretsFound: [],
    };
  }

  const data = parsed.data;
  const tableCounts: Record<string, number> = {};
  const missingTables: string[] = [];
  const forbiddenSet = new Set<string>(FORBIDDEN_BACKUP_COLUMNS);
  const secretsFoundSet = new Set<string>();

  for (const name of BACKUP_EXPORT_TABLES) {
    if (!Object.prototype.hasOwnProperty.call(data.tables, name)) {
      missingTables.push(name);
    }
  }

  for (const [tableName, rows] of Object.entries(data.tables)) {
    tableCounts[tableName] = rows.length;
    for (const row of rows) {
      for (const col of Object.keys(row)) {
        if (forbiddenSet.has(col)) {
          secretsFoundSet.add(`${tableName}.${col}`);
        }
      }
    }
  }

  const unexpectedSecretsFound = Array.from(secretsFoundSet).sort();
  if (data.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return {
      valid: false,
      error: `Unsupported backup schemaVersion ${data.schemaVersion} (expected ${BACKUP_SCHEMA_VERSION}).`,
      schemaVersion: data.schemaVersion,
      exportedAt: data.exportedAt,
      checksumSha256: data.checksumSha256.toLowerCase(),
      tableCounts,
      missingTables,
      unexpectedSecretsFound,
    };
  }

  if (unexpectedSecretsFound.length > 0) {
    return {
      valid: false,
      error: `Backup contains forbidden secret column(s): ${unexpectedSecretsFound.join(', ')}.`,
      schemaVersion: data.schemaVersion,
      exportedAt: data.exportedAt,
      checksumSha256: data.checksumSha256.toLowerCase(),
      tableCounts,
      missingTables,
      unexpectedSecretsFound,
    };
  }

  return {
    valid: missingTables.length === 0,
    ...(missingTables.length > 0
      ? { error: `Backup is missing table(s): ${missingTables.join(', ')}.` }
      : {}),
    schemaVersion: data.schemaVersion,
    exportedAt: data.exportedAt,
    checksumSha256: data.checksumSha256.toLowerCase(),
    tableCounts,
    missingTables,
    unexpectedSecretsFound,
  };
}

export const adminChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.').max(256),
  newPassword: z
    .string()
    .min(12, 'New password must be at least 12 characters.')
    .max(128, 'New password must be 128 characters or fewer.'),
});

export type AdminChangePasswordInput = z.infer<typeof adminChangePasswordSchema>;
