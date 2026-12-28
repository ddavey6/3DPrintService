# Implementation Status

**Last Updated:** 2026-12-27 (Stage 2 complete & verified locally)
**Active Stage:** Ready for Stage 3 — Google Drive Uploads, 3D Preview, Sliced `.gcode.3mf` & Screenshot OCR

## Completed

- **Stage 0 — Research & Architecture:** Approved by owner (5 TB Google Drive for Stage 3 uploads, free `*.workers.dev`/`*.pages.dev` start, Brevo + `ntfy` for Stage 4, Three.js 3D preview in Stage 3).
- **Stage 1 — Foundation:** Monorepo, CI, docs, `@cv3dp/core` integer-cent pricing/tax/deposit engine & 22-state machine, Worker API + D1 `0001_initial.sql`, PBKDF2 admin auth, CSRF/rate-limit/Turnstile guards, public storefront, iPhone-first admin dashboard.
- **Stage 2 — Filament Catalogue, Physical Spools & Atomic Reservations:**
  - `0002_inventory.sql` (catalogue, spools, append-only adjustment ledger, reservations + atomic `BEFORE INSERT` / `AFTER UPDATE` triggers preventing double-booking).
  - `0003_seed_bambu_catalogue.sql` (`328` genuine Bambu Lab products generated from MIT-licensed `Donkie/SpoolmanDB` via `scripts/generate-bambu-seed.mjs` with zero fabricated prices/SKUs).
  - Public live colour availability on `/materials` (`In Stock`, `Limited Stock`, `Special Order`), live colour picker & special-order notice on `/quote`, live colour autocomplete on `/estimate`, strict privacy scrubbing on `/api/public/catalogue`.
  - Admin `/admin/inventory` (spools, 6-mode iPhone quick adjust drawer including scale tare & personal print, history ledger, allocation planner, atomic reservations, CSV/Excel import preview/commit + template/backup exports) and `/admin/catalogue` (browse/edit/add custom brands/bulk import/export).
  - Admin navigation upgraded with 7 sidebar routes + 5-item iPhone bottom nav (`More` bottom sheet) and dashboard low-stock/reservation KPIs.
  - Real bugs caught & fixed during Playwright E2E and review: (1) HTML5 `stepMismatch` on `#adj-deduct-g` (`min="0.1" step="0.5"` rejected whole integers like `50`; fixed to `step="0.1"`); (2) `#add-prod-search` substring matching + stale `<select>` state in `AdminInventoryPage.tsx` (upgraded to multi-token matching over manufacturer/material/product/colour/code, auto-synced `newProductId` and `planProductId` with filtered/stocked lists, and removed selection IDs from `loadAll` dependencies to prevent re-fetch loops).

## Stage 2 Verification Evidence (2026-12-27)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`).
- `pnpm test:unit`: **33 / 33 passed** (17 pricing + 6 order-state + 10 inventory).
- `pnpm test:api`: **10 / 10 passed** (6 Stage 1 + 4 Stage 2 including simultaneous `Promise.all` reservation conflict `201` vs `409`, multi-spool atomic rollback, scale vs AMS reliability guard, and CSV bulk duplicate detection).
- `pnpm build`: **Passed** (Vite 8, `22.31 kB` CSS / `625.15 kB` JS; `175.49 kB` gzipped).
- `pnpm db:migrate:local`: **Passed** (`0001`, `0002`, `0003` — 22 + 17 + 329 commands on fresh local Wrangler D1 `4.177.0`).
- `pnpm test:e2e`: **Stage 1 regression PASSED** (desktop `1280×800` + iPhone `390×844`).
- `pnpm test:e2e:stage2`: **PASSED** on freshly migrated local D1 (desktop `1280×800` + iPhone `390×844`, zero console/page errors, zero horizontal overflow). Screenshots visually re-verified: `PLA BASIC` / `Aero Black` spools created via natural `"PLA Basic Black"` search, desktop filter chips wrap cleanly without clipping, and mobile tabs (`Spools`, `Reservations`, `Import / Export`) fit at `390px`.

## Not Yet Active / Pending

- No live Cloudflare Workers or D1 databases have been provisioned or deployed yet (requires owner approval).
- Stages 3–8 (Google Drive file uploads, 3D viewer, `.gcode.3mf`/OCR quote workbench, orders/e-Transfer/email/`ntfy`, Bambu Lab sync PoC, profitability reports, launch) are pending.

## Next Recommended Antigravity Model

- **Stage 3:** `Orchestrator (Gemini Neon)` (or `Gemini Neon` at `High`; `Gemini Helium` at `High` on trial plans).
