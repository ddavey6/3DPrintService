# Backup & Recovery

Never commit database backups (`backups/`, `backup-*.sql`, `cv3dp-backup-*.json` are gitignored). Store backups privately in your encrypted password manager or a private non-shared folder in Google Drive.

## 1. One-Click JSON Studio Backup & Checksum Verification (In-App)

Inside **Admin → Settings → Backup, Data Retention & Security**:

- **Download Studio Backup (.json)** (`GET /api/admin/backup/export`):
  - Exports all 17 studio data tables (`business_settings`, `pricing_rule_versions`, `printers`, `filament_products`, `spools`, `spool_adjustments`, `spool_reservations`, `quotes`, `quote_events`, `quote_files`, `payments`, `notification_logs`, `print_jobs`, `expenses`, `maintenance_logs`, `labour_logs`, `audit_logs`) with a **SHA-256 checksum**.
  - Explicitly **excludes** secrets and credentials: `admin_users`, `admin_sessions`, `bridge_tokens`, `rate_limit_buckets`, `quote_file_chunks`, and `quotes.public_token_hash` / `public_token_enc`.
- **Verify Backup File** (`POST /api/admin/backup/verify`):
  - Read-only structure, forbidden-column, and SHA-256 checksum check. Flags tampering, corruption, or missing tables without modifying live data.
- **Purge Expired Customer Files** (`POST /api/admin/files/cleanup-expired`):
  - Removes expired uploaded 3D model files (30-day retention default) from Google Drive / local D1 storage and marks `deleted_at`.

## 2. Full Logical SQL Backups (CLI with SHA-256 Sidecar)

Use [scripts/backup-d1.mjs](../scripts/backup-d1.mjs) monthly and before schema migrations:

```bash
node scripts/backup-d1.mjs --env local       # default
node scripts/backup-d1.mjs --env staging     # after staging exists
node scripts/backup-d1.mjs --env production  # after production exists
```

Writes `backups/cv3dp-<env>-YYYY-MM-DD.sql` plus a `.sha256` checksum sidecar.

## 3. Automatic Cloudflare D1 Time Travel (Free Tier)

Cloudflare D1 Free automatically keeps **7 days** of point-in-time recovery history at **\$0 cost**:

```bash
npx wrangler d1 time-travel info cv3dp-db-prod --env production
npx wrangler d1 time-travel restore cv3dp-db-prod --env production --timestamp=<ISO_TIMESTAMP>
```

## 4. Automated Restore Verification Drills

Run anytime (Drill 1 also runs in GitHub Actions CI):

```bash
pnpm test:backup
```

- **Drill 1:** Applies migrations `0001`–`0007` + sample studio records, dumps logical SQL, restores into a blank SQLite DB, and asserts `PRAGMA integrity_check = ok`, zero foreign-key errors, exact row counts across all 25 tables, and matching financial sums/triggers.
- **Drill 2:** Runs real `wrangler d1 export cv3dp-db-local --local`, restores into a blank SQLite DB, and verifies `integrity_check = ok` and all 329 seeded `filament_products`.
