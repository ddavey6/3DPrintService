# Implementation Status

**Last Updated:** 2026-12-31 (Stages 0–7 + ChatGPT Audit Remediation `P0`/`P1`/`P2` + UX Polish complete; password-protected Staging `cv3dp-api-staging` live with verified Google Drive uploads; **\$0 spent**; Production `cv3dp-api-prod` inactive awaiting owner approval)
**Active Stage:** Staging Live & Audit-Hardened — Ready for real spool import, live Bambu Studio file/screenshot calibration, optional Turnstile + Brevo/`ntfy` live secrets, optional Stage 5 LAN Bambu Lab probe, and Production launch approval

## January 1 pre-launch fixes (local only — not deployed)

- Migration 0013 replaces the known public-contact placeholder with the owner-approved contact and corrects only the legacy terms/deposit wording, preserving custom policies, payment settings, and order records. Apply to staging only after explicit approval, before deploying the Worker. The public API displays the current contact for historical acceptance snapshots containing the old placeholder without changing the saved contract.
- The operator must explicitly attest to review of the current print data in Bambu Studio when approving. Manual, imported-but-unverified and legacy approvals do not get the claim; approval revisions require a fresh attestation. The approved payload and audit log record it.
- Customer-supplied model fabrication only: custom CAD hours are disabled in new public estimates/requests and admin recalculation/approval. Existing CAD pricing fields and historical accounting remain readable; special-order filament procurement, standard and rush deposit calculations are unchanged.
- Real customer email delivery and Interac payment workflow remain unverified; staging and production unchanged by the local work.
- Local verification: full CI command passed (84 core tests, 1 pre-existing skipped real-file fixture, 45 API tests, logical backup/restore, production web build); all 13 migrations applied to empty local Wrangler D1. Focused API tests passed again after extending CAD validation assertions. Browser regression `pnpm test:e2e:prelaunch` passed both review paths and unpaid acceptance against the built frontend and real API with in-memory D1, because local Wrangler dev failed on this execution host (network interface enumeration). No deployment or hardware verification implied.

## Catalogue naming correction

Migration 0012 pauses 23 unstocked seeded entries (PLA Lite, original generic TPU, original single-colour PLA Silk, Support for PA/PET and Support for PLA White). The active catalogue retains 305 entries. Product labels follow the verified supplier URLs, including PLA Basic, PLA Silk+, PLA Silk Multi-Color, TPU for AMS, Support for ABS and Support for PLA/PETG. Archived variants remain available for historical references; their identity, spool weights and historical prices are retained. No physical stock or quote records are changed.

## Canadian spool price review, 2026-12-31

Migration 0010 fills 292 blank seeded catalogue entries from Bambu Lab Canada's regular single-spool CAD prices. Supplier links identify the source by product family and size. These are a dated reference, not a live feed. Confirm colour availability when ordering. Migration 0011 fills the remaining 36 entries using Canadian replacement prices. PETG HF follows PETG Basic ($21.99), PLA Lite follows PLA Basic ($22.99), original PLA Silk follows Silk+ ($22.99) and generic TPU follows TPU 95A HF ($53.99). Support for PA/PET uses the $44.99 price of a 500 g Support for PLA/PETG spool as a budget estimate only. Do not substitute the material. Recheck these values when updating the regular catalogue. No physical spool purchase records or saved quotes are rewritten.

A shortage is grouped across plates. Only actual grams beyond available stock drive the suggested purchase. Check the safety reserve, spool weight, shipping and tax before approval. Review linked rows after changing a job. If the studio will reuse leftovers, reduced and waived modes remain available.

## Quote review and acceptance

- Recalculate after editing price inputs. Every plate requires time and every filament requires a priced material and a positive weight. The server checks current stock again.
- A sent quote stays available during a revision preview. Approving replaces the offer. Older tracking tabs must refresh before accepting. Accepted quotes are locked against repricing.
- Acceptance responses respect the filament visibility setting and omit internal reservations and IP hashes.

## Customer filament comparison

- Shared read-only comparison guide opens from Home, Materials, Estimate (each plate), Quote Request, and order tracking. Only configured active materials are shown. General guidance is based on material families and Bambu Lab’s filament comparison guide; actual properties depend on grade and printing conditions. No price, inventory, or form changes are made.
- Local browser regression: `pnpm test:e2e:filaments` (requires local API and Chromium).

## December 31 follow-up (source changes only)

- Direct requests with multiple material rows need owner review unless the calculator supplies per-line weights. Imported plate counts and materials are locked on the request form. Clear the calculation to edit manually.
- Promo use and quote insertion share a D1 transaction. No migration required.
- Run Settings → Backup & Security → Purge Expired Customer Files manually. Each batch checks up to 25 uploads aged 30 days or more. Check the remaining count and retry storage failures. No scheduler is assumed.
- Mobile quote, estimate, catalogue, dashboard, tracking, pricing and settings updates require staging verification before launch. No deployment or hardware validation implied.

## Completed

- **Stage 0 — Research & Architecture:** Approved by owner (5 TB Google Drive for private uploads, free `*.workers.dev` start, Brevo Free + `ntfy.sh`, Three.js 3D preview).
- **Stage 1 — Foundation:** Monorepo, CI, docs, `@cv3dp/core` integer-cent pricing/deposit/BC tax engine & 22-state machine, Worker API + D1 `0001_initial.sql`, PBKDF2-SHA256 admin auth, public storefront, iPhone-first admin dashboard.
- **Stage 2 — Filament Catalogue, Physical Spools & Atomic Reservations:** `0002_inventory.sql` (atomic reservation triggers), `0003_seed_bambu_catalogue.sql` (328 genuine Bambu Lab products from MIT-licensed `SpoolmanDB`), live public `/materials` + `/quote` colour availability, `/admin/inventory`, `/admin/catalogue`.
- **Stage 3 — Google Drive Uploads, 3D Preview & Quote Workbench:** `0004_stage3_files_and_workbench.sql`, pure-fetch `GoogleDriveStorageAdapter` (`docs/STORAGE_GOOGLE_DRIVE.md`) + local-only D1 chunk fallback, file/ZIP-bomb/slicer/OCR parsers, lazy Three.js `ModelPreview3D.tsx`, lazy `Tesseract.js` OCR, `QuoteWorkbench.tsx`, quote acceptance & rendered Interac e-Transfer deposit instructions.
- **UI Redesign — "Pacific Studio" Light-First Design System (`docs/DESIGN_SYSTEM.md`):** Coastal light-first palette (`#f7fafc`, ocean teal `#0d8a82`, sky `#0284c7`, coral `#ea6337`, navy `#0f2438`), local-first font stack (`Outfit` / `Plus Jakarta Sans` / `JetBrains Mono` with crisp system fallbacks and zero third-party font CDN requests), `hero-studio.webp`, zero-dep `Icons.tsx`.
- **Stage 4 — Order Management, Interac e-Transfer Payments, Pickup Release & Notifications:** `0005_stage4_orders_payments_notifications.sql`, `payments.ts`, `notifications.ts` (`docs/NOTIFICATIONS.md`), `orders.ts`, `/admin/orders`, `/admin/notifications`, upgraded `TrackOrderPage.tsx`, BC BPCPA acceptance disclosure snapshot, and privacy-gated pickup address release.
- **Stage 5 — Bambu Lab Read-Only Sync PoC, Local Bridge & Print Job Reconciliation (`docs/BAMBU_SYNC.md`):** `bambu-sync.ts`, zero-dependency read-only MQTT bridge (`tools/bambu-bridge/`), `0006_stage5_bambu_sync.sql`, `bambu.ts`, upgraded `/admin/printers`, and `/admin` Dashboard sync strip. *(Physical hardware LAN probe deferred by owner; `sync_verified_on_hardware` remains honestly `0`.)*
- **Stage 6 — Operating Costs, Profitability & Bookkeeping Reports (`docs/FINANCE_AND_REPORTS.md`):** `finance.ts`, admin-only `FinanceSettings`, `0007_stage6_finance_reports.sql`, `/admin/expenses`, `/admin/reports`, 6-sheet `.xlsx` & CSV bookkeeping exports, BC PST (`$8k/$10k`) & CRA GST (`$25k/$30k`) thresholds, realized vs. estimated profitability (no contingency double-count), and owner-only order profitability card.
- **Stage 7 — Security Audit, UI Polish, Backup/Restore & 24-Step Acceptance QA (`docs/SECURITY_AUDIT.md`, `docs/LAUNCH_CHECKLIST.md`):**
  - Core security utilities (`packages/core/src/security.ts`): OWASP CSV/XLSX formula-injection sanitizer (`sanitizeSpreadsheetCell`), safe `Content-Disposition` filename sanitizer (`sanitizeDownloadFilename`), backup snapshot validator (`validateBackupSnapshotStructure`), and `adminChangePasswordSchema`.
  - API hardening: fail-closed `getRequiredSessionSecret()`, constant-time `DUMMY_PASSWORD_HASH`, `Sec-Fetch-Site` + `Origin` + `Referer` CSRF checks, `POST /api/admin/auth/change-password` (revokes other sessions), API CSP / HTTPS HSTS / `Cache-Control: no-store` headers, tracking link rate limit (`120/5m`), `GET /api/admin/security/status`, secret-free `GET /api/admin/backup/export`, and read-only `POST /api/admin/backup/verify`.
  - Web polish & backup UI: `apps/web/public/_headers` (copied to `dist/_headers`), formula-safe CSV/XLSX exports, `#backup-security-panel` (3×2 desktop / 2×3 mobile safeguard grid, download/verify JSON backup, purge expired files, rotate owner password), compact Home repo links, `.spec-pill` build-volume chips, and `btn-danger-outline` Cancel Order button.
  - Backup CLI & drills: `scripts/backup-d1.mjs` (SQL export + `.sha256` sidecar), `scripts/verify-backup-restore.mjs` (`pnpm test:backup`, Drill 1 also wired into `.github/workflows/ci.yml`), and gitignored `backups/` / `backup-*.sql` / `cv3dp-backup-*.json`.
- **ChatGPT Audit Remediation (`P0`–`P2` & Phase 2 UX Polish, 2026-12-29):**
  - **Pricing, Stock & Approval Reliability (`P0-1`, `P0-2`, `P0-4`):** Fixed mixed-material/multi-plate pricing carry-over, exact catalogue `productId` matching (`apps/api/src/lib/stock-matching.ts`, eliminating substring colour false matches), and strict stock-status escalation / 50% special-order deposit / 7–14 business-day lead times across server and workbench.
  - **Upload Integrity, Resilience & Admin State (`P1-1`–`P1-4`):** Deferred `quote_requested` notifications until attachments finish and added idempotent `POST /api/public/quotes/:token/finalize` with retry/recovery UI (`#upload-failure-recovery`); added offline/retry banners for config and catalogue (`ConfigContext.tsx`, `MaterialsPage.tsx`, `QuoteRequestPage.tsx`); fixed admin detail refetch loops (`loadedQuoteIdRef` / `loadedOrderIdRef` + already-selected/loading card-click guards preserving unsaved notes); added `mapParsedFilamentsToCustomerRequest` with side-by-side import confirmation (`#wb-confirm-import` gating approval); wired theme-synced explicit `TurnstileWidget.tsx`; added owner-only `#wb-margin-preview` card on the Quote Workbench (never exposed publicly).
  - **Performance & Tightened CSP (`P2`):** Removed external Google Fonts `<link>` tags, tightened `apps/web/public/_headers` CSP to `style-src 'self' 'unsafe-inline'; font-src 'self' data:;`, dynamically imported spreadsheet libraries (`papaparse`, `read-excel-file`, `write-excel-file`), lazy-loaded all 12 `/admin/*` pages, and configured Vite 8 Rolldown chunk splitting — cutting initial public `index` JS from `879.27 kB` (`234.47 kB` gzip) down to **`116.49 kB` (`29.45 kB` gzip)** (~87% smaller) with zero warnings.
  - **Public & Mobile Admin UX Simplification:** Homepage CTA hierarchy (`Get a Free Quote` primary), Basic/Advanced Estimate toggle with debounced `400 ms` auto server verification, Materials 4-chip filter defaulting to In Stock, Quote quick-pick colour swatches + collapsible `#quote-optional-details`, TrackOrder status-tailored `#track-next-step`, Policies plain-English "At a Glance" card, clickable Dashboard KPI tiles + monthly strip, mobile `< 960px` list/detail pane switching + sticky workbench actions on Quotes/Orders, exception order buttons grouped in `<details>`, and section jump pills on Settings/Pricing.

## Live Staging & Co-Editing Readiness (2026-12-28)

- **Dedicated Staging Worker & D1:** `cv3dp-api-staging` + `cv3dp-db-staging` (`WNAM`, migrations `0001`–`0007` applied, 328 Bambu Lab catalogue products seeded) deployed on Cloudflare Free tier (`$0` spent; `Davey Family Homeschool` untouched; `preview_urls = false`).
- **Password-Gated Staging Preview:** `siteAccessGateMiddleware` (`apps/api/src/lib/site-gate.ts`) protects all pages, assets (`run_worker_first = true`), and `/api/*` routes via `SITE_ACCESS_PASSWORD` with `X-Robots-Tag: noindex, nofollow`, constant-time verification, and `HttpOnly; SameSite=Lax; Secure` cookie.
- **Owner Admin Account Bootstrapped:** Owner set a distinct strong password directly in Cloudflare Dashboard (`ADMIN_BOOTSTRAP_PASSWORD`), signed in once to hash it into D1 (`admin_users = 1`), and removed the one-time bootstrap secret.
- **Google Drive Private Storage Verified:** All 4 `GOOGLE_DRIVE_*` secrets configured on `cv3dp-api-staging`. Fixed Cloudflare Workers `Illegal invocation` global `fetch` binding in `apps/api/src/lib/storage.ts` (`cd953a4`), redeployed, verified live `.stl` upload (`201`, `storage_provider = "google_drive"`), and cleaned up test records.
- **ChatGPT/Codex + Antigravity Co-Editing Setup:** Added root `AGENTS.md`, `.github/pull_request_template.md`, `docs/AI_COLLABORATION.md`, and root `package.json` scripts (`verify:ci`, `deploy:staging`, `db:migrate:staging`).

## Verification Evidence (2026-12-29)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`).
- `pnpm test:unit`: **76 / 76 passed** (10 test files, incl. `slicer-parser.test.ts` 9/9 and `security.test.ts` 4/4).
- `pnpm test:api`: **33 / 33 passed** (8 test files, incl. `audit-regressions.test.ts` 5/5 and `stage7.test.ts` 5/5).
- `pnpm test:backup`: **Passed** (Drill 1: 25 tables, `integrity_check=ok`, `fk_errors=0`; Drill 2: real Wrangler D1 export `310,449` bytes restored cleanly with `329` `filament_products`).
- `pnpm build`: **Passed** (0 warnings, `718ms`; `index-BRWWhWRB.css` `39.94 kB` / `7.64 kB` gzip; `index-C_Ezj-zs.js` **`116.49 kB` / `29.45 kB` gzip** down ~87% from `879.27 kB`; `vendor-react` `256.67 kB` / `81.61 kB` gzip; lazy-only `vendor-three` `614.77 kB` / `153.87 kB` gzip; `dist/_headers` present).
- `wrangler deploy --dry-run --env staging`: **Passed** (30 assets, `688.64 KiB` / `144.07 KiB` gzip, bound strictly to `cv3dp-db-staging`).
- Playwright E2E suites on isolated fresh local Wrangler D1 instances (`1280×800` desktop + `390×844` iPhone, zero console/page errors, zero horizontal overflow):
  - **ALL 8 / 8 suites passed:** `audit` (strict zero `console`/`pageerror`/`requestfailed`/`>=400`/external-font assertions), `stage1` (`test:e2e`), `stage2`, `stage3` (incl. real `Knitted_Bauble_Daniel.3mf` preview), `stage4`, `stage5`, `stage6`, and `stage7` (full 24-step acceptance workflow + backup export/verify/cleanup).

## Not Yet Active / Pending Owner Decisions

- **Production Deployment (`cv3dp-api-prod`):** Inactive awaiting explicit owner approval (see `docs/LAUNCH_CHECKLIST.md` & `docs/DEPLOYMENT.md`). **\$0 spent**; `Davey Family Homeschool` untouched.
- **Real Filament Spool Import:** Populate actual spools in **Admin → Inventory** (current catalogue has 328 Bambu Lab products with empty initial stock until owner imports spools).
- **Real Bambu Studio `.gcode.3mf` & Screenshot Calibration:** Test workbench extraction with real sliced exports and screenshots from the owner's X2D.
- **Turnstile Widget Keys:** Staging/production Cloudflare Turnstile site/secret keys not yet configured.
- **Stage 4 Live Notification Secrets:** Brevo Free & `ntfy.sh` secrets not yet set on `cv3dp-api-staging` (optional next step).
- **Stage 5 Physical Hardware Probe:** Deferred by owner; run `tools/bambu-bridge/poc-probe.mjs` on your home LAN whenever ready.
- **Courtenay / BC Business & Tax Confirmations:** GST (`5%`) and BC PST (`7%`) remain defaulted `OFF` pending owner verification of licensing, zoning, insurance, and tax thresholds.
- **Stage 8 (Optional Future):** Passkeys/Face ID MFA, automatic online slicing, Stripe/Square online checkout, custom `.ca` domain.

## Next Recommended Antigravity Model

- **Real Spool Import / Bambu File Calibration / Turnstile + Brevo/`ntfy` Wiring:** `Gemini Neon` at `Medium` (or `Gemini Helium` at `Medium` on trial plans).
- **Production Launch Prep & Final QA:** `Gemini Neon` at `High` (or `Gemini Helium` at `High` on trial plans).

### Slicer import corrections
The quote workbench accepts multiple standalone G-code files in one selection. Check current totals against the all-plates summary before recalculating. Screenshot parsing supports labelled plate rows and combined totals for single-material jobs. Verify actual screenshot recognition and material mapping during owner review.
