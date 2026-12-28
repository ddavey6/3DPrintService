# Implementation Status

**Last Updated:** 2026-12-28 (Stage 6 complete and verified locally; Stage 5 live LAN hardware probe deferred by owner)
**Active Stage:** Ready for Stage 7 — Security Audit, Mobile QA, UI Polish, Backup/Restore & Launch Prep

## Completed

- **Stage 0 — Research & Architecture:** Approved by owner (5 TB Google Drive for private uploads, free `*.workers.dev`/`*.pages.dev` start, Brevo + `ntfy` for Stage 4, Three.js 3D preview in Stage 3).
- **Stage 1 — Foundation:** Monorepo, CI, docs, `@cv3dp/core` integer-cent pricing/tax/deposit engine & 22-state machine, Worker API + D1 `0001_initial.sql`, PBKDF2 admin auth, CSRF/rate-limit/Turnstile guards, public storefront, iPhone-first admin dashboard.
- **Stage 2 — Filament Catalogue, Physical Spools & Atomic Reservations:** `0002_inventory.sql` (atomic reservation triggers), `0003_seed_bambu_catalogue.sql` (328 genuine Bambu Lab products from MIT-licensed `SpoolmanDB`), live public `/materials` + `/quote` colour availability, `/admin/inventory` (6-mode quick adjust, history ledger, allocation planner, CSV/Excel import/export), `/admin/catalogue`.
- **Stage 3 — Google Drive Uploads, 3D Preview & Quote Workbench:**
  - `0004_stage3_files_and_workbench.sql`, pure-fetch `GoogleDriveStorageAdapter` (`docs/STORAGE_GOOGLE_DRIVE.md`) + local-only D1 chunked adapter, `@cv3dp/core` file/ZIP-bomb/slicer/OCR parsers, lazy Three.js `ModelPreview3D.tsx`, lazy `Tesseract.js` OCR, `QuoteWorkbench.tsx`, quote acceptance & rendered e-Transfer deposit instructions.
- **UI Redesign — "Pacific Studio" Light-First Design System (`docs/DESIGN_SYSTEM.md`):**
  - Sunlit coastal light-first palette (`#f7fafc`, ocean teal `#0d8a82`, sky `#0284c7`, coral `#ea6337`, navy `#0f2438`), `Outfit` + `Plus Jakarta Sans` + `JetBrains Mono`, `apps/web/public/hero-studio.webp` (91 KB), zero-dep `Icons.tsx`.
- **Stage 4 — Order Management, Interac e-Transfer Payments, Pickup Release & Notifications:**
  - `0005_stage4_orders_payments_notifications.sql`, `payments.ts`, `notifications.ts` (`docs/NOTIFICATIONS.md`), `orders.ts`, `/admin/orders`, `/admin/notifications`, upgraded `TrackOrderPage.tsx`, BC BPCPA acceptance disclosure snapshot, and privacy-gated pickup address release.
- **Stage 5 — Bambu Lab Read-Only Sync PoC, Local Bridge & Print Job Reconciliation (`docs/BAMBU_SYNC.md`):**
  - `@cv3dp/core`: `bambu-sync.ts` (three-state `remain` guard, `home_flag & 0x80`, AMS Lite guard, `tray_weight: "0"` guard, `vt_tray`, privacy stripping, `mapBambuTrayMaterialToCode`, `classifyPrinterSyncHealth`) + `sync_problem` notification event.
  - Zero-dependency local bridge (`tools/bambu-bridge/`): `mqtt-readonly.mjs` (blocks every command except `pushall`), `poc-probe.mjs`, outbound-only `bridge.mjs` daemon, and `bridge.config.example.json`.
  - D1 migration `0006_stage5_bambu_sync.sql`, `apps/api/src/routes/bambu.ts`, upgraded `/admin/printers` (`AdminPrintersPage.tsx`), compact **Printers & Sync Status** strip on `/admin` Dashboard.
- **Stage 6 — Operating Costs, Profitability & Bookkeeping Reports (`docs/FINANCE_AND_REPORTS.md`):**
  - `@cv3dp/core`: `finance.ts` (integer-cent depreciation, electricity, sale-vs-retail filament costing, labour, estimated job profitability, realized period profitability with `contingencyCents: 0` to prevent failure double-counting, BC PST `$8k/$10k` & CRA GST `$25k/$30k` threshold evaluators, date range resolver, Zod schemas), admin-only `FinanceSettings` in `defaults.ts` (strictly scrubbed from public config allowlist), depreciation fields on `adminPrinterUpdateSchema`.
  - D1 migration `0007_stage6_finance_reports.sql`: `expenses`, `maintenance_logs`, and `labour_logs` tables + indexes.
  - API routes (`apps/api/src/routes/finance.ts`, mounted behind `requireAdmin`): Expenses CRUD, Maintenance CRUD (auto-links a single `maintenance_parts` expense when `costCents > 0`), Labour CRUD (business vs personal), `GET /orders/:id/profitability`, `GET /reports/summary?period=...`, plus `monthlyRevenueCents` / `monthlyEstimatedProfitCents` in `GET /dashboard` and depreciation fields on `PATCH /printers/:id`.
  - Web UI: `/admin/expenses` (`AdminExpensesPage.tsx` — 3 tabs, live stopwatch timer, auto-linked maintenance checkbox, mobile-safe form layout, CSV/Excel exports), `/admin/reports` (`AdminReportsPage.tsx` — period filters, 6-sheet Excel `.xlsx` bookkeeping workbook via `downloadMultiSheetXlsx` + CSV exports, Completed Revenue vs Deposits Held vs Cash Profit vs Economic Profit, no-double-count comparison, sale vs retail costing, personal printing isolation box, BC PST / CRA GST watch cards, revenue by material, order types, inventory valuation, printer utilization), owner-only `#order-profitability-card` + quick labour logging in `AdminOrdersPage.tsx`, `#finance-settings-panel` in `AdminSettingsPage.tsx`, depreciation inputs in `AdminPrintersPage.tsx`, and dashboard links/banner in `AdminDashboardPage.tsx`.
  - Standalone interactive preview artifact (`comox_valley_3d_printing_preview.html`): updated with Stage 6 `Expenses & Reports` tab (dynamic cash vs economic profit, sale vs retail costing, BC PST / CRA GST threshold bars, interactive expense & labour quick-add forms).

## Verification Evidence (2026-12-28, Stage 6)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`; re-checked `@cv3dp/web` after mobile CSS polish).
- `pnpm test:unit`: **69 / 69 passed** (9 test files, incl. `finance.test.ts` 7/7).
- `pnpm test:api`: **23 / 23 passed** (6 test files, incl. `stage6.test.ts` 3/3 covering auth guards, public config scrubbing, expenses/auto-linked maintenance/labour CRUD, no-double-count profitability, sale vs retail costing, deposits held vs completed revenue, inventory valuation, and BC PST / CRA GST thresholds).
- `pnpm build`: **Passed** (Vite 8 in `1.02s`; `index-mWRJSZil.css` `38.12 kB` / `7.30 kB` gzip; `index-DNaCIsJi.js` `849.45 kB` / `226.88 kB` gzip; lazy `ModelPreview3D` `623.13 kB` & OCR `17.21 kB`).
- `pnpm db:migrate:local`: **Passed** (`0001`–`0007` on fresh local Wrangler D1).
- Playwright E2E suites on fresh local Wrangler D1 instances (`desktop 1280×800` + `iPhone 390×844`, zero console/page errors, zero horizontal overflow):
  - `pnpm test:e2e`, `pnpm test:e2e:stage2`, `pnpm test:e2e:stage3`, `pnpm test:e2e:stage4`, `pnpm test:e2e:stage5`: **ALL 5 PASSED**.
  - `pnpm test:e2e:stage6`: **PASSED** (incl. `.xlsx` & `.csv` downloads; re-run after mobile CSS/form polish).
- Visual screenshot inspection completed for `desktop-admin-expenses.png`, `mobile-admin-expenses.png`, `desktop-admin-reports.png`, and `mobile-admin-reports.png` (re-inspected mobile shots after fixing `.profit-row` currency wrapping, `.report-bar-track` border, and `Printer` select width on `390×844`).
- Standalone HTML preview artifact: verified in headless Chrome (`1280×800` and `390×844`, `HERO_IMG` intact `720×540`, Stage 6 `Expenses & Reports` tab interactive add/log exercised, zero console/page errors, zero overflow).

## Not Yet Active / Pending

- **Live hardware PoC test deferred by owner:** Automatic Bambu Lab sync is **not** marked verified on physical hardware (`sync_verified_on_hardware` remains `0`) until the owner chooses to run `tools/bambu-bridge/poc-probe.mjs` / `bridge.mjs` against their X2D + AMS 2 Pro & A1 Mini on their home LAN.
- No live Cloudflare Workers, D1 databases, Google Drive OAuth secrets, Brevo API keys, or `ntfy` topics have been provisioned yet (requires owner approval / setup). Zero charges incurred (`$0`). `Davey Family Homeschool` untouched.
- Stages 7–8 (security audit, mobile QA, UI fine-tuning, backup/restore & launch prep; optional future upgrades) are pending.

## Next Recommended Antigravity Model

- **Stage 7 (Security Audit, Mobile QA, UI Polish, Backup/Restore & Launch Prep):** `Orchestrator (Gemini Neon)` (or `Gemini Neon` at `High`; `Gemini Helium` at `High` on trial plans).
