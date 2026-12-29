# Implementation Status

**Last Updated:** 2026-12-28 (Stages 0–7 complete; password-protected Staging `cv3dp-api-staging` live with verified Google Drive uploads; **\$0 spent**; Production `cv3dp-api-prod` inactive awaiting owner approval)
**Active Stage:** Staging Live & AI Co-Editing Ready — Ready for ChatGPT/Codex connection, UI fine-tuning, optional Stage 4 Brevo/`ntfy` live secrets, optional Stage 5 LAN Bambu Lab hardware probe, or Production launch approval

## Completed

- **Stage 0 — Research & Architecture:** Approved by owner (5 TB Google Drive for private uploads, free `*.workers.dev` start, Brevo Free + `ntfy.sh`, Three.js 3D preview).
- **Stage 1 — Foundation:** Monorepo, CI, docs, `@cv3dp/core` integer-cent pricing/deposit/BC tax engine & 22-state machine, Worker API + D1 `0001_initial.sql`, PBKDF2-SHA256 admin auth, public storefront, iPhone-first admin dashboard.
- **Stage 2 — Filament Catalogue, Physical Spools & Atomic Reservations:** `0002_inventory.sql` (atomic reservation triggers), `0003_seed_bambu_catalogue.sql` (328 genuine Bambu Lab products from MIT-licensed `SpoolmanDB`), live public `/materials` + `/quote` colour availability, `/admin/inventory`, `/admin/catalogue`.
- **Stage 3 — Google Drive Uploads, 3D Preview & Quote Workbench:** `0004_stage3_files_and_workbench.sql`, pure-fetch `GoogleDriveStorageAdapter` (`docs/STORAGE_GOOGLE_DRIVE.md`) + local-only D1 chunk fallback, file/ZIP-bomb/slicer/OCR parsers, lazy Three.js `ModelPreview3D.tsx`, lazy `Tesseract.js` OCR, `QuoteWorkbench.tsx`, quote acceptance & rendered Interac e-Transfer deposit instructions.
- **UI Redesign — "Pacific Studio" Light-First Design System (`docs/DESIGN_SYSTEM.md`):** Coastal light-first palette (`#f7fafc`, ocean teal `#0d8a82`, sky `#0284c7`, coral `#ea6337`, navy `#0f2438`), `Outfit` + `Plus Jakarta Sans` + `JetBrains Mono`, `hero-studio.webp`, zero-dep `Icons.tsx`.
- **Stage 4 — Order Management, Interac e-Transfer Payments, Pickup Release & Notifications:** `0005_stage4_orders_payments_notifications.sql`, `payments.ts`, `notifications.ts` (`docs/NOTIFICATIONS.md`), `orders.ts`, `/admin/orders`, `/admin/notifications`, upgraded `TrackOrderPage.tsx`, BC BPCPA acceptance disclosure snapshot, and privacy-gated pickup address release.
- **Stage 5 — Bambu Lab Read-Only Sync PoC, Local Bridge & Print Job Reconciliation (`docs/BAMBU_SYNC.md`):** `bambu-sync.ts`, zero-dependency read-only MQTT bridge (`tools/bambu-bridge/`), `0006_stage5_bambu_sync.sql`, `bambu.ts`, upgraded `/admin/printers`, and `/admin` Dashboard sync strip. *(Physical hardware LAN probe deferred by owner; `sync_verified_on_hardware` remains honestly `0`.)*
- **Stage 6 — Operating Costs, Profitability & Bookkeeping Reports (`docs/FINANCE_AND_REPORTS.md`):** `finance.ts`, admin-only `FinanceSettings`, `0007_stage6_finance_reports.sql`, `/admin/expenses`, `/admin/reports`, 6-sheet `.xlsx` & CSV bookkeeping exports, BC PST (`$8k/$10k`) & CRA GST (`$25k/$30k`) thresholds, realized vs. estimated profitability (no contingency double-count), and owner-only order profitability card.
- **Stage 7 — Security Audit, UI Polish, Backup/Restore & 24-Step Acceptance QA (`docs/SECURITY_AUDIT.md`, `docs/LAUNCH_CHECKLIST.md`):**
  - Core security utilities (`packages/core/src/security.ts`): OWASP CSV/XLSX formula-injection sanitizer (`sanitizeSpreadsheetCell`), safe `Content-Disposition` filename sanitizer (`sanitizeDownloadFilename`), backup snapshot validator (`validateBackupSnapshotStructure`), and `adminChangePasswordSchema`.
  - API hardening: fail-closed `getRequiredSessionSecret()`, constant-time `DUMMY_PASSWORD_HASH`, `Sec-Fetch-Site` + `Origin` + `Referer` CSRF checks, `POST /api/admin/auth/change-password` (revokes other sessions), API CSP / HTTPS HSTS / `Cache-Control: no-store` headers, tracking link rate limit (`120/5m`), `GET /api/admin/security/status`, secret-free `GET /api/admin/backup/export`, and read-only `POST /api/admin/backup/verify`.
  - Web polish & backup UI: `apps/web/public/_headers` (copied to `dist/_headers`), formula-safe CSV/XLSX exports, `#backup-security-panel` (3×2 desktop / 2×3 mobile safeguard grid, download/verify JSON backup, purge expired files, rotate owner password), `QuoteWorkbench.tsx` fix preserving customer-selected `productId` & human colour name on `.gcode.3mf` import, compact Home repo links, `.spec-pill` build-volume chips, `btn-danger-outline` Cancel Order button, and removal of all stale stage labels.
  - Backup CLI & drills: `scripts/backup-d1.mjs` (SQL export + `.sha256` sidecar), `scripts/verify-backup-restore.mjs` (`pnpm test:backup`, Drill 1 also wired into `.github/workflows/ci.yml`), and gitignored `backups/` / `backup-*.sql` / `cv3dp-backup-*.json`.
  - Updated standalone preview artifact (`comox_valley_3d_printing_preview.html`) with Stage 7 **Backup & Security** tab (interactive SHA-256 backup demo + `$0` safeguards + launch checklist).

## Live Staging & Co-Editing Readiness (2026-12-28)

- **Dedicated Staging Worker & D1:** `cv3dp-api-staging` + `cv3dp-db-staging` (`WNAM`, migrations `0001`–`0007` applied, 328 Bambu Lab catalogue products seeded) deployed on Cloudflare Free tier (`$0` spent; `Davey Family Homeschool` untouched; `preview_urls = false`).
- **Password-Gated Staging Preview:** `siteAccessGateMiddleware` (`apps/api/src/lib/site-gate.ts`) protects all pages, assets (`run_worker_first = true`), and `/api/*` routes via `SITE_ACCESS_PASSWORD` with `X-Robots-Tag: noindex, nofollow`, constant-time verification, and `HttpOnly; SameSite=Lax; Secure` cookie.
- **Owner Admin Account Bootstrapped:** Owner set a distinct strong password directly in Cloudflare Dashboard (`ADMIN_BOOTSTRAP_PASSWORD`), signed in once to hash it into D1 (`admin_users = 1`), and removed the one-time bootstrap secret.
- **Google Drive Private Storage Verified:** All 4 `GOOGLE_DRIVE_*` secrets configured on `cv3dp-api-staging`. Fixed Cloudflare Workers `Illegal invocation` global `fetch` binding in `apps/api/src/lib/storage.ts` (`cd953a4`), redeployed, verified live `.stl` upload (`201`, `storage_provider = "google_drive"`), and cleaned up test records.
- **ChatGPT/Codex + Antigravity Co-Editing Setup:** Added root `AGENTS.md`, `.github/pull_request_template.md`, `docs/AI_COLLABORATION.md`, and root `package.json` scripts (`verify:ci`, `deploy:staging`, `db:migrate:staging`).

## Verification Evidence (2026-12-28)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`).
- `pnpm test:unit`: **73 / 73 passed** (10 test files, incl. `security.test.ts` 4/4).
- `pnpm test:api`: **28 / 28 passed** (7 test files, incl. `stage7.test.ts` 5/5 with `SITE_ACCESS_PASSWORD` gate tests).
- `pnpm test:backup`: **Passed** (Drill 1: 25 tables, `integrity_check=ok`, `fk_errors=0`; Drill 2: real Wrangler D1 export `307,872` bytes restored cleanly with `329` `filament_products`).
- `pnpm build`: **Passed** (`index-BOmWyU6D.css` `38.87 kB` / `7.41 kB` gzip; `index-pkj0tKZq.js` `859.16 kB` / `229.38 kB` gzip; lazy `ModelPreview3D` `623.13 kB` & OCR `17.21 kB`; `dist/_headers` present).
- Playwright E2E suites on fresh local Wrangler D1 instances (`1280×800` desktop + `390×844` iPhone, zero console/page errors, zero horizontal overflow):
  - **ALL 7 suites passed:** `stage1`, `stage2`, `stage3`, `stage4`, `stage5`, `stage6`, and `stage7` (full 24-step acceptance workflow + backup export/verify/cleanup).
- Live Staging smoke tests passed: locked `/` & `/api/public/config` return `401` (`noindex, nofollow`), wrong password returns `401`, valid password sets `HttpOnly; Secure` cookie and unlocks `/` + `/api/public/config` (`200`), live Google Drive upload returns `201` (`storage_provider = "google_drive"`).

## Not Yet Active / Pending Owner Decisions

- **Production Deployment (`cv3dp-api-prod`):** Inactive awaiting explicit owner approval (see `docs/LAUNCH_CHECKLIST.md` & `docs/DEPLOYMENT.md`). **\$0 spent**; `Davey Family Homeschool` untouched.
- **Stage 4 Live Notification Secrets:** Brevo Free & `ntfy.sh` secrets not yet set on `cv3dp-api-staging` (optional next step).
- **Stage 5 Physical Hardware Probe:** Deferred by owner; run `tools/bambu-bridge/poc-probe.mjs` on your home LAN whenever ready.
- **Courtenay / BC Business & Tax Confirmations:** GST (`5%`) and BC PST (`7%`) remain defaulted `OFF` pending owner verification.
- **Stage 8 (Optional Future):** Passkeys/Face ID MFA, automatic online slicing, Stripe/Square online checkout, custom `.ca` domain.

## Next Recommended Antigravity Model

- **UI Fine-Tuning / Feature Work:** `Gemini Neon` at `High` (or `Gemini Helium` at `High` on trial plans).
- **Brevo/`ntfy` Wiring, Bambu LAN Check, or Production Deploy:** `Gemini Neon` at `Medium` (or `Gemini Helium` at `Medium` on trial plans).
