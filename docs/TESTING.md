# Testing Guide

## Test Layers

1. **Unit Tests (`packages/core`) — Vitest**
   - Command: `pnpm test:unit`
   - Covers: 12 default materials, spec worked examples ($20 and $90), multi-plate & multi-copy handling (including `quantitiesAlreadyMultiplied`), double-count detection (`totalGrams` vs component sum), minimum order floor, rush surcharge, CAD/finishing services, special-order procurement formulas (including `$22.99` spool / `100g` = `$20.69` surcharge / `$40.69` total), discounts, non-compounded GST & BC PST, deposit rules & capping, `PROCUREMENT_EXCEEDS_TOTAL` warning, inventory reserve planning grams, external URL SSRF/protocol validation, 22-state order transitions, **Stage 3 file validation / ZIP-bomb guards / printer fit**, **selective-decompression `.gcode.3mf` & unsliced `.3mf` & `.gcode` parsing** (including conditional local verification on `Knitted_Bauble_Daniel.3mf`), and **Bambu Studio OCR text parsing**.
2. **API Integration Tests (`apps/api`) — Vitest + Node 22 `node:sqlite` D1 Adapter**
   - Command: `pnpm test:api`
   - Runs all sorted migrations (`0001`–`0004`) against an in-memory SQLite DB matching D1's prepared statement / batch API.
   - Covers: health check, strict public config scrubbing, server-authoritative estimate calculation, quote creation validation, Turnstile gate, rate limiting (`429`), tracking token SHA-256 lookup & privacy, admin PBKDF2 login/logout/auth rejection (`401`), CSRF origin rejection (`403`), immutable pricing rule versioning, settings persistence, audit logging, **Stage 2 inventory/triggers/concurrency**, **Stage 3 upload security / SHA-256 download roundtrip / live stock shortfall / `409` procurement block / customer acceptance without pickup-address leak / mocked `GoogleDriveStorageAdapter`**.
3. **Browser End-to-End Tests (`stage1.spec.ts`, `stage2.spec.ts`, `stage3.spec.ts`) — `playwright-core` + System Chrome**
   - Starts built SPA + API via `wrangler dev --local` on port `8787`, executes real browser flows across Desktop (`1280×800`) and iPhone (`390×844`) viewports, checks zero console/page errors and zero horizontal overflow.
   - `stage1.spec.ts`: light/dark theme toggle, `$20`/`$90` estimate math, server verify, MakerWorld quote submission + tracking lookup, admin auth rejection & success, quote review, pricing v2 snapshot immutability.
   - `stage2.spec.ts`: seeded Bambu Lab catalogue, custom brand creation, 2 physical spools, kitchen scale `gross - tare`, personal print deduction + history badge, CSV bulk import preview/commit, allocation planner + atomic reservation + release, public `/materials` live badges, prefilled `/quote`, and iPhone `More` bottom sheet.
   - `stage3.spec.ts`: `.stl` + real `Knitted_Bauble_Daniel.3mf` upload & lazy Three.js 3D preview (`89.5 × 87.8 × 98.7 mm · 334,510 tris`), admin download HTTP `200`, 3D preview modal, unsliced `.3mf` guidance, sliced `.gcode.3mf` import, stock shortfall + special-order pricing, quote approval, customer acceptance, and rendered Interac e-Transfer deposit instructions (zero unreplaced `{{...}}` placeholders and zero leaked pickup address).

## Running Everything

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm db:migrate:local
pnpm test:e2e
pnpm test:e2e:stage2
pnpm test:e2e:stage3
```
