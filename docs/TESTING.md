# Testing Guide

## Test Layers

1. **Unit Tests (`packages/core`) — Vitest**
   - Command: `pnpm test:unit`
   - Covers: 12 default materials, spec worked examples ($20 and $90), multi-plate & multi-copy handling (including `quantitiesAlreadyMultiplied`), double-count detection (`totalGrams` vs component sum), minimum order floor, rush surcharge, CAD/finishing services, special-order procurement formulas (including `$22.99` spool / `100g` = `$20.69` surcharge / `$40.69` total), discounts, non-compounded GST & BC PST, deposit rules & capping, `PROCUREMENT_EXCEEDS_TOTAL` warning, inventory reserve planning grams, external URL SSRF/protocol validation, 22-state order transitions, **Stage 3 file validation / ZIP-bomb guards / printer fit / slicer & OCR parsing**, **Stage 4 payment summary math, strict pickup-address privacy gate, notification template rendering, pickup deadline, and BC supply-by dates**, **Stage 5 Bambu MQTT normalizer (three-state `remain`, `home_flag 0x80`, AMS Lite, `tray_weight: "0"`, privacy stripping), sync health thresholds, and `mqtt-readonly.mjs` packet framing + command blocking**, **Stage 6 depreciation/hr, electricity, filament actual vs retail cost, labour, estimated vs realized profitability (strictly no contingency double-counting), BC PST/GST thresholds, date range resolver, and public settings scrubbing**, and **Stage 7 OWASP CSV/XLSX formula-injection sanitization, safe download filename sanitization, backup snapshot secret-leak/structure validation, and password-change schema**.
2. **API Integration Tests (`apps/api`) — Vitest + Node 22 `node:sqlite` D1 Adapter**
   - Command: `pnpm test:api`
   - Runs all sorted migrations (`0001`–`0007`) against an in-memory SQLite DB matching D1's prepared statement / batch API.
   - Covers: health check, strict public config scrubbing, server-authoritative estimate calculation, quote creation validation, Turnstile gate, rate limiting (`429`), tracking token SHA-256 lookup & privacy, admin PBKDF2 login/logout/auth rejection (`401`), CSRF origin rejection (`403`), immutable pricing rule versioning, settings persistence, audit logging, **Stage 2 inventory/triggers/concurrency**, **Stage 3 upload security / SHA-256 download roundtrip / live stock shortfall / `409` procurement block / mocked `GoogleDriveStorageAdapter`**, **Stage 4 auth guards, mocked Brevo & `ntfy` payloads, `PICKUP_NOT_READY` `409`, deposit & balance `409` gates, partial payments, auto-reserve & atomic SQLite-trigger consumption/release, pickup window request, dedupe cooldown, unconfigured fallback, and over-refund `409`**, **Stage 5 Bearer/cookie auth guards, SHA-256 bridge token create/revoke, simulator vs live `syncVerifiedOnHardware`, RFID auto-create + public catalogue sync, scale-weight protection, stale timestamp rejection, untagged slot linking, spool removal preservation, duplicate `FINISH` idempotency, personal/failed reconciliation (`409 ALREADY_RECONCILED`), business double-deduction guard, and offline error reporting + manual print logging**, **Stage 6 auth guards, public config privacy, expenses CRUD, auto-linked maintenance expense, business vs personal labour, sale vs retail filament costing, deposits vs completed revenue, zero contingency double-counting, inventory valuation, and BC PST/CRA GST threshold triggers**, and **Stage 7 CSP/HSTS/`no-store` headers, `Sec-Fetch-Site`/Origin/Referer CSRF guards, fail-closed `SESSION_SECRET`, constant-time login dummy hash, password rotation revoking other sessions, tracking rate limit, concurrent reservation race safety (`201` vs `409`), cancellation reservation release, partial refund math, `uncollected` state, expired file purge, secret-free backup export, and SHA-256 checksum verify/tamper detection**.
3. **Backup & Restore Drills (`scripts/verify-backup-restore.mjs`)**
   - Command: `pnpm test:backup` (Drill 1 runs in CI with `--skip-wrangler`)
   - Drill 1 populates migrations `0001`–`0007` + studio rows, dumps logical SQL, restores into a fresh SQLite DB, and verifies `PRAGMA integrity_check = ok`, zero FK errors, exact row counts across all 25 tables, and matching financial sums/triggers.
   - Drill 2 runs real `wrangler d1 export cv3dp-db-local --local`, restores into a fresh SQLite DB, and verifies `integrity_check = ok` and all 329 seeded `filament_products`.
4. **Browser End-to-End Tests (`stage1.spec.ts`–`stage7.spec.ts`) — `playwright-core` + System Chrome**
   - Starts built SPA + API via `wrangler dev --local` on port `8787`, executes real browser flows across Desktop (`1280×800`) and iPhone (`390×844`) viewports, checks zero console/page errors and zero horizontal overflow.
   - `stage1.spec.ts`: light/dark theme toggle, `$20`/`$90` estimate math, server verify, MakerWorld quote submission + tracking lookup, admin auth rejection & success, quote review, pricing v2 snapshot immutability.
   - `stage2.spec.ts`: seeded Bambu Lab catalogue, custom brand creation, 2 physical spools, kitchen scale `gross - tare`, personal print deduction + history badge, CSV bulk import preview/commit, allocation planner + atomic reservation + release, public `/materials` live badges, prefilled `/quote`, and iPhone `More` bottom sheet.
   - `stage3.spec.ts`: `.stl` + real `Knitted_Bauble_Daniel.3mf` upload & lazy Three.js 3D preview (`89.5 × 87.8 × 98.7 mm · 334,510 tris`), admin download HTTP `200`, 3D preview modal, unsliced `.3mf` guidance, sliced `.gcode.3mf` import, stock shortfall + special-order pricing, quote approval, customer acceptance, and rendered Interac e-Transfer deposit instructions (zero unreplaced `{{...}}` placeholders and zero leaked pickup address).
   - `stage4.spec.ts`: BC Distance Sales disclosure box, quote acceptance with strict hidden pickup address, `/admin/orders` deposit confirmation & atomic `115 g` spool reservation, production queue transitions to `ready_for_pickup` consuming `100 g` (`reserved_g = 0`), customer pickup card + preferred pickup window submission, final balance recording & order completion (hiding address again), `/admin/notifications` log verification, and desktop + `390×844` overflow checks.
   - `stage5.spec.ts`: honest PoC banner, bridge token create/revoke, `#sim-ams-loaded` auto-created RFID spool + untagged slot picker, kitchen scale weigh (`700 - 250 = 450 g`), AMS re-sync scale-weight protection, spool removal preservation (`storage_shelf`), personal (`35 g`) & failed (`12 g`) print job reconciliation, live `403 g` Slot 1 check, stale reading guard, dashboard Printer Status strip, and desktop + `390×844` overflow checks.
   - `stage6.spec.ts`: finance settings persistence + public config scrubbing, `/admin/expenses` CRUD + auto-linked maintenance expense + business/personal labour logs, `/admin/orders` `#order-profitability-card` + quick labour logging, `/admin/reports` Cash vs Economic Profit, no-double-count card, personal printing box, BC PST & CRA GST thresholds, period presets, multi-sheet `.xlsx` & `.csv` download verification, and desktop + iPhone `More` sheet `390×844` overflow checks.
   - `stage7.spec.ts`: full 24-step acceptance workflow (public `/materials` live stock → `/quote` STL 3D preview → submit → `/admin/quotes` `.gcode.3mf` import preserving `productId` → approve → `/track/` BC disclosure & hidden address → accept & e-Transfer instructions → `/admin/orders` deposit & atomic `115 g` reservation → production & `100 g` consume → pickup address revealed & window requested → balance paid & order completed → labour logged → `/admin/reports` `$20.00` revenue), plus `/admin/settings` `#backup-security-panel` JSON backup export/verify/cleanup, zero console/page errors, and `1280×800` + `390×844` polish screenshots.

## Running Everything

```bash
pnpm typecheck
pnpm test
pnpm test:backup
pnpm build
pnpm db:migrate:local
pnpm test:e2e
pnpm test:e2e:stage2
pnpm test:e2e:stage3
pnpm test:e2e:stage4
pnpm test:e2e:stage5
pnpm test:e2e:stage6
pnpm test:e2e:stage7
```
