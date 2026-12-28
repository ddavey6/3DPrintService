# Security Audit — Comox Valley 3D Printing (Stage 7)

**Audit Date:** 2026-12-28
**Scope:** `@cv3dp/core`, `apps/api` (Hono Worker + D1), `apps/web` (React 19 SPA + static `_headers`), `tools/bambu-bridge/`, backup/export utilities.

## Summary of Controls

| Area | Control Implemented | Verification |
|---|---|---|
| **Authentication** | PBKDF2-SHA256 (`100,000` iterations, 16-byte salt, constant-time compare); HttpOnly + SameSite=Lax + HTTPS `Secure` session cookies (SHA-256 hashed in D1); `DUMMY_PASSWORD_HASH` executed on unknown emails to reduce timing leaks | `api.test.ts`, `stage7.test.ts` |
| **Password Rotation** | `POST /api/admin/auth/change-password` requires 12+ chars, verifies current password, updates hash atomically, and revokes all other active sessions | `stage7.test.ts` |
| **Fail-Closed Secrets** | `getRequiredSessionSecret()` throws outside `ENVIRONMENT=local` when `SESSION_SECRET` is missing or shorter than 24 chars | `stage7.test.ts` |
| **CSRF Protection** | Mutating `/api/admin/*` requests reject `Sec-Fetch-Site` other than `same-origin`/`none`, mismatched `Origin`, and mismatched `Referer` (`403`) | `stage7.test.ts` |
| **HTTP Security Headers** | API sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `CSP: default-src 'none'`, HTTPS `HSTS`, and `Cache-Control: no-store` on `/api/admin/*`, `/api/sync/*`, and `/api/public/quotes/*`. Static SPA serves `apps/web/public/_headers` with strict CSP allowing only self, Google Fonts, Turnstile, and lazy Tesseract OCR WASM/CDN | `stage7.test.ts`, Vite build (`dist/_headers`), E2E suites |
| **Authorization & Privacy** | Public `/api/public/config` uses an allowlist scrubber (excludes private pickup address, e-Transfer email, finance rates, tax thresholds). Residential pickup address releases strictly in `ready_for_pickup`/`pickup_scheduled`/`uncollected` when deposit is satisfied. Admin file downloads require valid session | `api.test.ts`, `stage3.test.ts`, `stage4.test.ts`, `stage6.test.ts`, `stage7.test.ts` |
| **Rate Limiting & Bot Protection** | D1-backed buckets: `admin_login` (`10/15m`), `estimate` (`60/m`), `quote_submit` (`10/h`), `file_upload` (`20/h`), `quote_track` (`120/5m`), `quote_accept` (`15/h`), `pickup_req` (`10/h`), `backup_export` (`10/h`), `bambu_bridge` (`120/m`). Turnstile bypass allowed only in `local` with explicit flag | `api.test.ts`, `stage7.test.ts` |
| **File Upload Safety** | Server checks byte size (`25 MB` max), extension, magic bytes (`.stl`, `.3mf`, `.obj`, `.step`), ZIP-bomb compression ratio guard, stores in private Google Drive (or local D1 fallback), strips CRLF/quotes/traversal via `sanitizeDownloadFilename()` on `Content-Disposition`, supports expired file purge (`POST /api/admin/files/cleanup-expired`) | `files.test.ts`, `stage3.test.ts`, `stage7.test.ts` |
| **Spreadsheet Formula Injection** | `sanitizeSpreadsheetCell()` prefixes OWASP formula characters (`=`, `+`, `-`, `@`, leading whitespace) with `'` across CSV and single/multi-sheet XLSX exports while preserving legitimate negative numbers/currency | `security.test.ts` |
| **SQL Injection & XSS** | Parameterized D1 queries everywhere (`bambu.ts` and `finance.ts` dynamic `UPDATE` builders interpolate only hardcoded column names with `?N` placeholders). Zero `dangerouslySetInnerHTML`; only `ModelPreview3D.tsx` clears its own canvas mount via `innerHTML = ''` | Static ripgrep scan |
| **Reservation Race Safety** | SQLite `BEFORE INSERT` trigger `trg_spool_reservation_check_insert` rejects double-booking atomically (`INSUFFICIENT_AVAILABLE_FILAMENT`); cancelling releases reserved grams automatically | `inventory.test.ts`, `stage7.test.ts` |
| **Safe Backups** | JSON export (`GET /api/admin/backup/export`) explicitly excludes `admin_users`, `admin_sessions`, `bridge_tokens`, `rate_limit_buckets`, `quote_file_chunks`, and `quotes.public_token_hash` / `public_token_enc`. SHA-256 verification flags tampering and forbidden columns | `security.test.ts`, `stage7.test.ts`, `verify-backup-restore.mjs` |
| **Local Printer Isolation** | `tools/bambu-bridge/mqtt-readonly.mjs` physically blocks every command except `pushall`, sends outbound HTTPS only, strips Wi-Fi/credential fields, requires revocable SHA-256-hashed bridge tokens | `bambu-sync.test.ts`, `stage5.test.ts` |

## Findings Resolved in Stage 7

1. **Fallback session secret outside local dev:** Replaced all `c.env.SESSION_SECRET ?? 'cv3dp-local-salt'` sites across `admin.ts`, `public.ts`, `workbench.ts`, and `orders.ts` with fail-closed `getRequiredSessionSecret(c.env)`.
2. **CSRF hardening gaps:** Added `Sec-Fetch-Site` and `Referer` fallback origin checks to `isAllowedOrigin()`.
3. **Unknown-email timing difference:** Added `DUMMY_PASSWORD_HASH` PBKDF2 verification when an email is absent/inactive.
4. **Missing owner password rotation:** Added `POST /api/admin/auth/change-password` revoking other active sessions.
5. **Missing API CSP/HSTS/`no-store` & static `_headers`:** Added Worker middleware headers and `apps/web/public/_headers`.
6. **CSV/XLSX formula injection:** Added `sanitizeSpreadsheetCell()` in `@cv3dp/core` and wired it into `downloadCsv`, `downloadXlsx`, and `downloadMultiSheetXlsx`.
7. **Unbounded tracking link polling:** Added `quote_track` rate limit (`120 / 5 min` per hashed IP) on `GET /api/public/quotes/:token`.
8. **Attachment header hardening:** Wired `sanitizeDownloadFilename()` on `Content-Disposition` downloads.
9. **Backup exposure risk & missing checksum check:** Added `GET /api/admin/backup/export` (explicit secret-free projection), `POST /api/admin/backup/verify`, `GET /api/admin/security/status`, `scripts/backup-d1.mjs`, and `scripts/verify-backup-restore.mjs`.

## Residual Risks / Owner Items Before Production

- **Turnstile keys & `SESSION_SECRET`:** Must be generated and configured separately in Cloudflare `staging` and `production` environments before exposing publicly.
- **No MFA / Passkey enrollment yet:** Password login (`12+` chars + rate limit + session rotation) is active; WebAuthn Passkeys are deferred to Stage 8.
- **Static CSP `'unsafe-inline'`:** Needed solely for the tiny inline anti-flash theme script in `apps/web/index.html` and style attributes; safe to move to an external script/nonce later if desired.
- **Bambu Lab hardware probe deferred:** `sync_verified_on_hardware` remains `0` until you choose to run `tools/bambu-bridge/poc-probe.mjs` on your home LAN.
