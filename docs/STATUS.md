# Implementation Status

**Last Updated:** 2026-12-28 (Stage 4 complete and verified locally)
**Active Stage:** Ready for Stage 5 — Bambu Lab Read-Only Integration Proof of Concept (plus optional UI fine-tuning pass)

## Completed

- **Stage 0 — Research & Architecture:** Approved by owner (5 TB Google Drive for private uploads, free `*.workers.dev`/`*.pages.dev` start, Brevo + `ntfy` for Stage 4, Three.js 3D preview in Stage 3).
- **Stage 1 — Foundation:** Monorepo, CI, docs, `@cv3dp/core` integer-cent pricing/tax/deposit engine & 22-state machine, Worker API + D1 `0001_initial.sql`, PBKDF2 admin auth, CSRF/rate-limit/Turnstile guards, public storefront, iPhone-first admin dashboard.
- **Stage 2 — Filament Catalogue, Physical Spools & Atomic Reservations:** `0002_inventory.sql` (atomic reservation triggers), `0003_seed_bambu_catalogue.sql` (328 genuine Bambu Lab products from MIT-licensed `SpoolmanDB`), live public `/materials` + `/quote` colour availability, `/admin/inventory` (6-mode quick adjust, history ledger, allocation planner, CSV/Excel import/export), `/admin/catalogue`.
- **Stage 3 — Google Drive Uploads, 3D Preview & Quote Workbench:**
  - `0004_stage3_files_and_workbench.sql`, pure-fetch `GoogleDriveStorageAdapter` (`docs/STORAGE_GOOGLE_DRIVE.md`) + local-only D1 chunked adapter, `@cv3dp/core` file/ZIP-bomb/slicer/OCR parsers, lazy Three.js `ModelPreview3D.tsx`, lazy `Tesseract.js` OCR, `QuoteWorkbench.tsx`, quote acceptance & rendered e-Transfer deposit instructions.
- **UI Redesign — "Pacific Studio" Light-First Design System (`docs/DESIGN_SYSTEM.md`):**
  - Sunlit coastal light-first palette (`#f7fafc`, ocean teal `#0d8a82`, sky `#0284c7`, coral `#ea6337`, navy `#0f2438`), `Outfit` + `Plus Jakarta Sans` + `JetBrains Mono`, `apps/web/public/hero-studio.webp` (91 KB), zero-dep `Icons.tsx`.
- **Stage 4 — Order Management, Interac e-Transfer Payments, Pickup Release & Notifications:**
  - `@cv3dp/core`: `payments.ts` (`computePaymentSummary`, `shouldReleasePickupAddress`, `renderNotificationTemplate`, `computePickupDeadlineIso`, `computeBcSupplyDateIso`), notification defaults & schemas (including `deposit_confirmed` and `order_completed` in `adminManualNotifySchema`).
  - D1 migration `0005_stage4_orders_payments_notifications.sql`: 13 lifecycle/BC compliance columns on `quotes`, append-only `payments` ledger, and `notification_logs` audit/dedupe/daily-cap table.
  - Pure-fetch notification service (`apps/api/src/lib/notifications.ts`, setup guide in `docs/NOTIFICATIONS.md`): Brevo Free (`300/day`, `285/day` UTC soft cap) + `ntfy.sh` free iPhone push with ASCII `Title` sanitization, deduplication cooldowns, and graceful `skipped_unconfigured` fallback.
  - API routes (`apps/api/src/routes/orders.ts` + wired `admin.ts`, `workbench.ts`, `public.ts`): hard deposit gate (`409 DEPOSIT_REQUIRED`), completion balance gate (`409 OUTSTANDING_BALANCE`), over-refund gate (`409 REFUND_EXCEEDS_PAID`), manual pickup-email privacy gate (`409 PICKUP_NOT_READY`), atomic auto-reserve on deposit confirmation, trigger-backed filament consumption at `ready_for_pickup`, release on cancel/refund, failed-print waste logging, immutable BC BPCPA `acceptance_snapshot_json` + `bc_supply_date`, strict pickup address release on `GET /api/public/quotes/:token`, and `POST /api/public/quotes/:token/pickup-request`.
  - Web UI: `/admin/orders` (`AdminOrdersPage.tsx`), `/admin/notifications` (`AdminNotificationsPage.tsx`), upgraded `TrackOrderPage.tsx` (BC disclosure box, payment summary, privacy-gated `#pickup-instructions-card` + pickup window form, filament ETA, customer timeline), `AdminDashboardPage.tsx`, `AdminQuotesPage.tsx` (`Manage Order & Payments →`), `AdminSettingsPage.tsx` (editable email templates & toggles), and `AdminLayout.tsx` (kept `"Filament Catalogue"` inside mobile `More` sheet).
  - Updated standalone interactive preview artifact (`comox_valley_3d_printing_preview.html`) with Stage 4 `Orders & Payments`, `Notifications`, BC disclosure, and pickup-address privacy demo.

## Verification Evidence (2026-12-28, Stage 4)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`).
- `pnpm test:unit`: **56 / 56 passed** (7 test files, incl. `payments.test.ts`).
- `pnpm test:api`: **15 / 15 passed** (4 test files, incl. `stage4.test.ts` with mocked Brevo/`ntfy` and `PICKUP_NOT_READY` guard).
- `pnpm build`: **Passed** (Vite 8; `index-Y6ndVgGV.css` `34.22 kB` / `6.72 kB` gzip; lazy `ModelPreview3D` `623.13 kB` & OCR `17.21 kB`).
- `pnpm db:migrate:local`: **Passed** (`0001`–`0005` on fresh local Wrangler D1).
- `pnpm test:e2e`, `pnpm test:e2e:stage2`, `pnpm test:e2e:stage3`, `pnpm test:e2e:stage4`: **ALL 4 PASSED** on fresh local D1 (`desktop 1280×800` + `iPhone 390×844`, zero console/page errors, zero horizontal overflow).
- Visual screenshot inspection completed for `desktop-admin-orders.png`, `mobile-admin-orders.png`, `desktop-track-pickup.png`, and `desktop-admin-notifications.png`.
- Standalone HTML preview artifact: verified in headless Chrome (`1280×800` and `390×844`, `HERO_IMG` intact, Stage 4 payment/privacy/notification demo exercised, zero console/page errors, zero overflow).

## Not Yet Active / Pending

- No live Cloudflare Workers, D1 databases, Google Drive OAuth secrets, Brevo API keys, or `ntfy` topics have been provisioned yet (requires owner approval / setup).
- Stages 5–8 (Bambu Lab X2D / AMS 2 Pro / A1 Mini read-only sync PoC, operating costs & profitability reports, security audit & launch, optional future upgrades) are pending.

## Next Recommended Antigravity Model

- **Stage 5 (Bambu Lab PoC) & UI Fine-Tuning:** `Orchestrator (Gemini Neon)` (or `Gemini Neon` at `High`; `Gemini Helium` at `High` on trial plans).
