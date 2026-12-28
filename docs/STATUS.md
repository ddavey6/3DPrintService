# Implementation Status

**Last Updated:** 2026-12-28 (Stage 5 complete and verified locally; live LAN hardware probe pending owner test)
**Active Stage:** Ready for Stage 6 — Operating Costs, Profitability & Bookkeeping Reports (plus optional owner LAN PoC probe & UI fine-tuning pass)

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
  - `@cv3dp/core`: `bambu-sync.ts` (three-state `remain` guard, `home_flag & 0x80` check, AMS Lite guard, `tray_weight: "0"` guard, `vt_tray`, strict privacy stripping, `mapBambuTrayMaterialToCode`, `classifyPrinterSyncHealth`, Stage 5 Zod schemas) + `sync_problem` notification event.
  - Zero-dependency local bridge (`tools/bambu-bridge/`): `mqtt-readonly.mjs` (physically blocks every command except `pushall`), `mqtt-readonly.d.mts`, `poc-probe.mjs` one-shot LAN diagnostic CLI with `--save-sanitized-fixture`, outbound-only `bridge.mjs` daemon, and `bridge.config.example.json` (`bridge.config.json` gitignored).
  - D1 migration `0006_stage5_bambu_sync.sql`: 8 telemetry/reliability columns on `printers`, `bridge_tokens` (SHA-256 hashed, revocable), `printer_telemetry_snapshots` (60s dedupe ring for live MQTT packets, pruned to 50/printer), and `print_jobs` (`external_job_key` UNIQUE, `hours_recorded` idempotency guard).
  - API routes (`apps/api/src/routes/bambu.ts`, mounted at `/api/sync/bambu` and `/api/admin`): Bearer-authenticated `/push` & `/error`, hashed token CRUD, honest simulator (`isSimulated: true` never flips `sync_verified_on_hardware`), RFID auto-create/match + public catalogue live stock, kitchen-scale protection (`reliability=5` over `ams_sync=1`), stale timestamp rejection, untagged slot linking, spool removal preservation (`storage_shelf`, preserving `remaining_g` & `reserved_g`), live DB spool hydration onto `liveState.trays` in `GET /printers`, duplicate `FINISH` idempotency, personal/failed/business reconciliation (`409 ALREADY_RECONCILED`, business double-deduction prevention), and offline manual print logging.
  - Web UI: upgraded `/admin/printers` (`AdminPrintersPage.tsx` with honest PoC banner, semantic sync pills and status badges, AMS trays, scale-protected indicator, slot linking, print-job reconciliation, bridge tokens, simulator), compact **Printers & Sync Status** strip on `/admin` Dashboard, mobile placeholder polish in `AdminOrdersPage.tsx`, and Pacific Studio CSS styles in `components.css`.
  - Updated standalone interactive preview artifact (`comox_valley_3d_printing_preview.html`) with Stage 5 `Printers & Sync` tab and simulator/scale-protection/reconciliation demo.

## Verification Evidence (2026-12-28, Stage 5)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`).
- `pnpm test:unit`: **62 / 62 passed** (8 test files, incl. `bambu-sync.test.ts` and `mqtt-readonly.mjs` packet framing + non-`pushall` block).
- `pnpm test:api`: **20 / 20 passed** (5 test files, incl. `stage5.test.ts` covering all 11 assertion groups).
- `pnpm build`: **Passed** (Vite 8; `index-Dn9ReONa.css` `36.31 kB` / `7.04 kB` gzip; lazy `ModelPreview3D` `623.13 kB` & OCR `17.21 kB`).
- `pnpm db:migrate:local`: **Passed** (`0001`–`0006` on fresh local Wrangler D1).
- Playwright E2E suites on fresh local D1 (`desktop 1280×800` + `iPhone 390×844`, zero console/page errors, zero horizontal overflow):
  - `pnpm test:e2e`, `pnpm test:e2e:stage2`, `pnpm test:e2e:stage3`, `pnpm test:e2e:stage4`: **ALL 4 PASSED**.
  - `pnpm test:e2e:stage5`: **PASSED** (re-run after fixing `loadAll()` refresh order, `measurement_source === 'scale'` badge check, CSS token names, semantic `error`/`FAILED` badges, and live `403 g` Slot 1 hydration).
- Visual screenshot inspection completed for updated `desktop-admin-printers.png` and `mobile-admin-printers.png` (confirmed styled green `Live` & grey `Not Connected` pills, red `error`/`FAILED` badges, live `403 g` on Slot 1, and clean `390×844` layout).
- Standalone HTML preview artifact: verified in headless Chrome (`1280×800` and `390×844`, `HERO_IMG` intact, Stage 5 simulator + scale protection + reconcile exercised, zero console/page errors, zero overflow).

## Not Yet Active / Pending

- **Live hardware PoC test pending:** Automatic Bambu Lab sync is **not** marked verified on physical hardware until the owner runs `tools/bambu-bridge/poc-probe.mjs` / `bridge.mjs` against their X2D + AMS 2 Pro & A1 Mini on their home LAN.
- No live Cloudflare Workers, D1 databases, Google Drive OAuth secrets, Brevo API keys, or `ntfy` topics have been provisioned yet (requires owner approval / setup). Zero charges incurred (`$0`).
- Stages 6–8 (operating costs & profitability reports, security audit & launch, optional future upgrades) are pending.

## Next Recommended Antigravity Model

- **Stage 6 (Operating Costs, Profitability & Bookkeeping Reports):** `Orchestrator (Gemini Neon)` (or `Gemini Neon` at `High`; `Gemini Helium` at `High` on trial plans).
