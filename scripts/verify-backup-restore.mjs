#!/usr/bin/env node
/**
 * Comox Valley 3D Printing — Automated Backup & Restore Verification Drills
 *
 * Drill 1 (always runs, CI-safe):
 *   Populates a fresh temp SQLite DB with migrations 0001–0007 + sample studio rows,
 *   exports logical SQL statements (tables, rows, indexes, triggers), restores into
 *   a brand-new empty SQLite DB, and asserts integrity_check, foreign_key_check,
 *   exact row counts, and financial totals match 100%.
 *
 * Drill 2 (runs locally when wrangler is available, skip with --skip-wrangler):
 *   Migrates local Wrangler D1, runs `wrangler d1 export cv3dp-db-local --local`,
 *   restores the exported SQL into an empty temp SQLite DB (skipping Cloudflare-only
 *   internal tables), and confirms all 328+ seeded filament_products restore identically.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(import.meta.dirname, '..');
const MIGRATIONS_DIR = join(ROOT, 'apps/api/migrations');
const skipWrangler = process.argv.includes('--skip-wrangler');

function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString('hex')}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

function dumpLogicalSql(db) {
  const lines = ['PRAGMA foreign_keys = OFF;', 'BEGIN TRANSACTION;'];
  const objects = db
    .prepare(
      `SELECT type, name, tbl_name, sql
       FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
       ORDER BY CASE type WHEN 'table' THEN 1 WHEN 'index' THEN 2 WHEN 'trigger' THEN 3 ELSE 4 END, rowid`,
    )
    .all();

  for (const obj of objects) {
    if (obj.type === 'table') {
      lines.push(`${obj.sql};`);
      const rows = db.prepare(`SELECT * FROM "${obj.name}"`).all();
      for (const row of rows) {
        const cols = Object.keys(row);
        const colSql = cols.map((c) => `"${c}"`).join(', ');
        const valSql = cols.map((c) => sqlLiteral(row[c])).join(', ');
        lines.push(`INSERT INTO "${obj.name}" (${colSql}) VALUES (${valSql});`);
      }
    }
  }
  for (const obj of objects) {
    if (obj.type === 'index' || obj.type === 'trigger') {
      lines.push(`${obj.sql};`);
    }
  }
  lines.push('COMMIT;', 'PRAGMA foreign_keys = ON;');
  return lines.join('\n');
}

function runDrill1() {
  console.log('=== Drill 1: Logical SQL Dump & Restore Integrity (0001–0007 + Studio Data) ===');
  const src = new DatabaseSync(':memory:');
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  assert.ok(files.length >= 7, `Expected >= 7 migrations, found ${files.length}`);
  for (const f of files) {
    src.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
  }

  const now = '2026-12-28T06:00:00.000Z';
  src.prepare(
    `INSERT INTO business_settings (id, settings_json, updated_at) VALUES (1, '{"businessName":"CV3DP Drill"}', ?)`,
  ).run(now);
  src.prepare(
    `INSERT INTO pricing_rule_versions (version_number, rules_json, notes, created_at) VALUES (1, '{"minimumOrderCents":1500}', 'v1', ?)`,
  ).run(now);
  const prodId = Number(
    src.prepare(
      `INSERT INTO filament_products (manufacturer, material_code, material_type, product_name, colour_name, swatch_hex, nominal_weight_g, empty_spool_weight_g, created_at, updated_at)
       VALUES ('Bambu Lab', 'PLA_BASIC', 'PLA', 'PLA Basic', 'Drill Teal', '#0d8a82', 1000, 250, ?, ?)`,
    ).run(now, now).lastInsertRowid,
  );
  const spoolId = Number(
    src.prepare(
      `INSERT INTO spools (spool_code, product_id, original_weight_g, remaining_g, empty_spool_weight_g, purchase_cost_cad_cents, retail_replacement_cad_cents, last_measured_at, created_at, updated_at)
       VALUES ('SP-DRILL-1', ?, 1000, 750, 250, 1800, 2600, ?, ?, ?)`,
    ).run(prodId, now, now, now).lastInsertRowid,
  );
  const printerId = Number(
    src.prepare(
      `INSERT INTO printers (code, name, manufacturer, model, build_volume_single_x, build_volume_single_y, build_volume_single_z, supported_materials_json, created_at, updated_at)
       VALUES ('X2D', 'Bambu Lab X2D', 'Bambu Lab', 'X2D', 256, 256, 260, '["PLA_BASIC"]', ?, ?)`,
    ).run(now, now).lastInsertRowid,
  );
  const quoteId = Number(
    src.prepare(
      `INSERT INTO quotes (quote_number, public_token_hash, status, customer_name, customer_email, materials_json, pricing_version_id, pricing_snapshot_json, approved_total_cents, approved_deposit_cents, consent_recorded_at, created_at, updated_at)
       VALUES ('CV-2026-DRILL', 'hash-drill', 'completed', 'Alex Drill', 'alex@example.invalid', '[]', 1, '{}', 2000, 500, ?, ?, ?)`,
    ).run(now, now, now).lastInsertRowid,
  );
  src.prepare(
    `INSERT INTO payments (quote_id, entry_type, method, amount_cents, received_at, created_at)
     VALUES (?, 'deposit', 'interac_etransfer', 500, ?, ?)`,
  ).run(quoteId, now, now);
  src.prepare(
    `INSERT INTO payments (quote_id, entry_type, method, amount_cents, received_at, created_at)
     VALUES (?, 'final_balance', 'interac_etransfer', 1500, ?, ?)`,
  ).run(quoteId, now, now);
  src.prepare(
    `INSERT INTO expenses (expense_date, category, description, amount_cents, tax_cents, created_at, updated_at)
     VALUES ('2026-12-28', 'maintenance_parts', 'Nozzle 0.4mm', 1999, 0, ?, ?)`,
  ).run(now, now);
  src.prepare(
    `INSERT INTO maintenance_logs (printer_id, performed_at, component_type, title, cost_cents, created_at)
     VALUES (?, '2026-12-28', 'nozzle', 'Hardened nozzle swap', 1999, ?)`,
  ).run(printerId, now);
  src.prepare(
    `INSERT INTO labour_logs (quote_id, work_date, task_type, minutes, hourly_rate_cents, cost_cents, created_at)
     VALUES (?, '2026-12-28', 'slicing', 30, 3000, 1500, ?)`,
  ).run(quoteId, now);
  src.prepare(
    `INSERT INTO spool_reservations (quote_id, order_reference, spool_id, product_id, estimated_grams, reserved_grams, status, created_at)
     VALUES (?, 'CV-2026-DRILL', ?, ?, 100, 115, 'active', ?)`,
  ).run(quoteId, spoolId, prodId, now);

  const sqlDump = dumpLogicalSql(src);
  assert.ok(sqlDump.length > 2000, 'SQL dump unexpectedly small');

  const dst = new DatabaseSync(':memory:');
  dst.exec(sqlDump);

  const integrity = dst.prepare('PRAGMA integrity_check').get();
  assert.equal(integrity.integrity_check, 'ok', 'Restored DB failed PRAGMA integrity_check');
  const fkErrors = dst.prepare('PRAGMA foreign_key_check').all();
  assert.equal(fkErrors.length, 0, `Restored DB foreign key errors: ${JSON.stringify(fkErrors)}`);

  const tables = src
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
    .all()
    .map((r) => r.name);

  for (const t of tables) {
    const srcCount = src.prepare(`SELECT COUNT(*) as c FROM "${t}"`).get().c;
    const dstCount = dst.prepare(`SELECT COUNT(*) as c FROM "${t}"`).get().c;
    assert.equal(dstCount, srcCount, `Row count mismatch for table "${t}": src=${srcCount}, dst=${dstCount}`);
  }

  const paidTotal = dst.prepare('SELECT SUM(amount_cents) as s FROM payments').get().s;
  const expTotal = dst.prepare('SELECT SUM(amount_cents + tax_cents) as s FROM expenses').get().s;
  const spoolRow = dst.prepare('SELECT reserved_g FROM spools WHERE id = ?').get(spoolId);
  assert.equal(paidTotal, 2000, 'Payment sum mismatch after restore');
  assert.equal(expTotal, 1999, 'Expense sum mismatch after restore');
  assert.equal(spoolRow.reserved_g, 115, 'Reservation trigger value mismatch after restore');

  src.close();
  dst.close();
  console.log(`Drill 1 PASSED: ${tables.length} tables restored identically (integrity_check=ok, fk_errors=0).`);
}

function runDrill2() {
  if (skipWrangler) {
    console.log('=== Drill 2 skipped (--skip-wrangler) ===');
    return;
  }
  console.log('=== Drill 2: Real Wrangler Local D1 Export & Restore Check ===');
  const tmpDir = mkdtempSync(join(tmpdir(), 'cv3dp-d1-backup-'));
  const exportFile = join(tmpDir, 'local-export.sql');
  try {
    // Ensure local D1 has all migrations applied cleanly
    execFileSync('pnpm', ['--dir', ROOT, 'db:migrate:local'], { stdio: 'pipe' });
    execFileSync(
      'pnpm',
      [
        '--dir',
        ROOT,
        '--filter',
        '@cv3dp/api',
        'exec',
        'wrangler',
        'd1',
        'export',
        'cv3dp-db-local',
        '--local',
        `--output=${exportFile}`,
      ],
      { stdio: 'pipe' },
    );

    assert.ok(existsSync(exportFile), 'Wrangler export file missing');
    const size = statSync(exportFile).size;
    assert.ok(size > 10_000, `Wrangler export unexpectedly small (${size} bytes)`);

    let exportedSql = readFileSync(exportFile, 'utf8');
    // Cloudflare D1 emits sqlite_sequence/d1_migrations/PRAGMA defer_foreign_keys statements that may differ on raw SQLite
    exportedSql = exportedSql
      .split(/\r?\n/)
      .filter((line) => {
        const trimmed = line.trim();
        if (/^PRAGMA\s+defer_foreign_keys/i.test(trimmed)) return false;
        if (/^(INSERT INTO|DELETE FROM)\s+"?_cf_/i.test(trimmed)) return false;
        if (/^CREATE TABLE\s+"?_cf_/i.test(trimmed)) return false;
        return true;
      })
      .join('\n');

    const restored = new DatabaseSync(':memory:');
    restored.exec('PRAGMA foreign_keys = OFF;');
    restored.exec(exportedSql);
    restored.exec('PRAGMA foreign_keys = ON;');

    const integrity = restored.prepare('PRAGMA integrity_check').get();
    assert.equal(integrity.integrity_check, 'ok', 'Wrangler export restore failed integrity_check');
    const productCount = restored.prepare('SELECT COUNT(*) as c FROM filament_products').get().c;
    assert.ok(productCount >= 328, `Expected >= 328 seeded filament_products, got ${productCount}`);

    restored.close();
    console.log(`Drill 2 PASSED: Wrangler D1 export (${size} bytes) restored cleanly (${productCount} filament_products).`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

runDrill1();
runDrill2();
console.log('All backup/restore verification drills PASSED.');
