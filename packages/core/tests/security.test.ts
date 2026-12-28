import { describe, expect, it } from 'vitest';
import {
  BACKUP_EXPORT_TABLES,
  BACKUP_SCHEMA_VERSION,
  adminChangePasswordSchema,
  sanitizeDownloadFilename,
  sanitizeSpreadsheetCell,
  validateBackupSnapshotStructure,
} from '../src/security.ts';

function buildValidSnapshot() {
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  for (const name of BACKUP_EXPORT_TABLES) {
    tables[name] = [];
  }
  tables.quotes = [{ id: 1, quote_number: 'CV-2026-0001', customer_name: 'Alex' }];
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: '2026-12-28T06:00:00.000Z',
    environment: 'local',
    checksumSha256: 'a'.repeat(64),
    tables,
  };
}

describe('security utilities', () => {
  it('neutralizes CSV/Excel formula injection payloads while preserving negative numbers and CAD currency', () => {
    expect(sanitizeSpreadsheetCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeSpreadsheetCell('+2+3')).toBe("'+2+3");
    expect(sanitizeSpreadsheetCell('-1+1')).toBe("'-1+1");
    expect(sanitizeSpreadsheetCell('-cmd|"/c whoami"!A0')).toBe("'-cmd|\"/c whoami\"!A0");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A5)')).toBe("'@SUM(A1:A5)");
    expect(sanitizeSpreadsheetCell('\t=HYPERLINK("https://evil.example")')).toBe(
      "'\t=HYPERLINK(\"https://evil.example\")",
    );

    expect(sanitizeSpreadsheetCell(-25.74)).toBe(-25.74);
    expect(sanitizeSpreadsheetCell(100.5)).toBe(100.5);
    expect(sanitizeSpreadsheetCell('-25.74')).toBe('-25.74');
    expect(sanitizeSpreadsheetCell('-$31.31')).toBe('-$31.31');
    expect(sanitizeSpreadsheetCell('-128.7%')).toBe('-128.7%');
    expect(sanitizeSpreadsheetCell('Normal Note')).toBe('Normal Note');
    expect(sanitizeSpreadsheetCell(null)).toBe('');
    expect(sanitizeSpreadsheetCell(undefined)).toBe('');
  });

  it('sanitizes download filenames against CRLF, quotes, semicolons, and path traversal', () => {
    expect(sanitizeDownloadFilename('part.stl\r\nX-Evil: 1')).toBe('part.stlX-Evil: 1');
    expect(sanitizeDownloadFilename('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(sanitizeDownloadFilename('bracket"foo;bar\'baz.3mf')).toBe('bracket_foo_bar_baz.3mf');
    expect(sanitizeDownloadFilename('   ')).toBe('download.bin');
    expect(sanitizeDownloadFilename('..')).toBe('download.bin');
  });

  it('validates clean backup snapshots and rejects secret leakage or missing tables', () => {
    const valid = validateBackupSnapshotStructure(buildValidSnapshot());
    expect(valid.valid).toBe(true);
    expect(valid.missingTables).toEqual([]);
    expect(valid.unexpectedSecretsFound).toEqual([]);
    expect(valid.tableCounts.quotes).toBe(1);

    const leaked = buildValidSnapshot();
    leaked.tables.quotes = [{ id: 1, public_token_enc: 'secret', password_hash: 'hash' }];
    const leakRes = validateBackupSnapshotStructure(leaked);
    expect(leakRes.valid).toBe(false);
    expect(leakRes.unexpectedSecretsFound).toContain('quotes.password_hash');
    expect(leakRes.unexpectedSecretsFound).toContain('quotes.public_token_enc');

    const missing = buildValidSnapshot();
    delete missing.tables.expenses;
    const missingRes = validateBackupSnapshotStructure(missing);
    expect(missingRes.valid).toBe(false);
    expect(missingRes.missingTables).toEqual(['expenses']);
  });

  it('enforces strong minimum length on adminChangePasswordSchema', () => {
    expect(adminChangePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'short' }).success).toBe(false);
    expect(
      adminChangePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'LongStrongPassword!2026' }).success,
    ).toBe(true);
  });
});
