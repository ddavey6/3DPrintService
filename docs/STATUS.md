# Implementation Status

**Last Updated:** 2026-12-27 (Stage 3 complete & verified locally)
**Active Stage:** Ready for Stage 4 — Order Management, Interac e-Transfer Payments, Pickup Release & Notifications

## Completed

- **Stage 0 — Research & Architecture:** Approved by owner (5 TB Google Drive for private uploads, free `*.workers.dev`/`*.pages.dev` start, Brevo + `ntfy` for Stage 4, Three.js 3D preview in Stage 3).
- **Stage 1 — Foundation:** Monorepo, CI, docs, `@cv3dp/core` integer-cent pricing/tax/deposit engine & 22-state machine, Worker API + D1 `0001_initial.sql`, PBKDF2 admin auth, CSRF/rate-limit/Turnstile guards, public storefront, iPhone-first admin dashboard.
- **Stage 2 — Filament Catalogue, Physical Spools & Atomic Reservations:** `0002_inventory.sql` (atomic reservation triggers), `0003_seed_bambu_catalogue.sql` (328 genuine Bambu Lab products from MIT-licensed `SpoolmanDB`), live public `/materials` + `/quote` colour availability, `/admin/inventory` (6-mode quick adjust, history ledger, allocation planner, CSV/Excel import/export), `/admin/catalogue`.
- **Stage 3 — Google Drive Uploads, 3D Preview & Quote Workbench:**
  - `0004_stage3_files_and_workbench.sql` (`quote_files`, local-dev `quote_file_chunks`, `slicer_imports`, encrypted `public_token_enc`, approved quote snapshot fields).
  - Pure-fetch `GoogleDriveStorageAdapter` (OAuth2 refresh + Drive v3 resumable upload + download/delete; setup guide in `docs/STORAGE_GOOGLE_DRIVE.md`) plus local-only `LocalD1ChunkedStorageAdapter` gated strictly to `ENVIRONMENT === 'local'`.
  - `@cv3dp/core`: `files.ts` (STL/OBJ/STEP/3MF validation, O(entries) ZIP central-directory bomb guard, filename sanitizer, X2D/A1 Mini fit check), `slicer-parser.ts` (selective-decompression Bambu `.gcode.3mf`, unsliced `.3mf`, `.gcode` parser), `ocr-parser.ts` (Bambu Studio OCR text parser with double-count guard).
  - API: `POST /api/public/quotes/:token/files`, enriched `GET /api/public/quotes/:token` (public metadata + rendered e-Transfer deposit instructions, never `storageKey` or `privatePickupAddress`), `POST /api/public/quotes/:token/accept`, admin `download`/`delete`/`cleanup-expired`/`recalculate` (live stock + printer compatibility)/`approve` (`PROCUREMENT_EXCEEDS_TOTAL` `409` guard).
  - Web: lazy-loaded `ModelPreview3D.tsx` (Three.js `.stl`/`.3mf`/`.obj`, on-demand WebGL rendering, X2D/A1 Mini fit badges, scale presets, WebGL thumbnail fallback), lazy `Tesseract.js` `screenshot-ocr.ts` (dark-mode auto-inversion + 2× upscale), `QuoteWorkbench.tsx`, upgraded `/quote`, `/admin/quotes`, and `/track/:token`.
  - **Real bugs caught & fixed during Stage 3 visual E2E review:**
    1. Unreplaced `{{AMOUNT}}`, `{{INTERAC_EMAIL}}`, `{{REFERENCE}}` placeholders in e-Transfer instructions card — interpolated server-side in `public.ts` (`GET` + `accept`) and regression-checked in `stage3.spec.ts`.
    2. Mobile `390px` right-edge clipping in `.admin-quotes-grid` / `.workbench-plate` (masked by `overflow-x: hidden`) — fixed with `minmax(0, 1fr)`, `min-width: 0; max-width: 100%`, wider desktop workbench column, and panel `maxRight` assertion in `stage3.spec.ts`.
    3. `"Loading 3D mesh..."` overlay lingering for one frame over the rendered model — fixed by rendering the first frame before publishing dimensions.
    4. `onDimensionsMeasured` remaining inside `ModelPreview3D.tsx` `useEffect` deps caused re-parse loops on the 334,510-triangle `.3mf` mesh + continuous 60fps RAF starved software WebGL — fixed by removing the callback from deps and switching to on-demand rendering (`controls.enableDamping = false`).

## Stage 3 Verification Evidence (2026-12-27)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`).
- `pnpm test:unit`: **50 / 50 passed** (including conditional real `Knitted_Bauble_Daniel.3mf` parsed in `< 100ms` without decompressing 32 MB mesh XML).
- `pnpm test:api`: **12 / 12 passed** (Stage 1 + Stage 2 + Stage 3 upload security, SHA-256 download roundtrip, stock shortfall, `409` procurement guard, pricing v2 lock, quote acceptance privacy, and mocked `GoogleDriveStorageAdapter`).
- `pnpm build`: **Passed** (Vite 8; lazy chunks verified: `ModelPreview3D-B0iHjlft.js` `609K` / `src-Bd6pD74c.js` `17K` / main `index-CVDiYE92.js` `687K` / `index-BkJX5IlF.css` `26K`).
- `pnpm db:migrate:local`: **Passed** (`0001`–`0004` on fresh local Wrangler D1 `4.177.0`).
- `pnpm test:e2e` (Stage 1) & `pnpm test:e2e:stage2` (Stage 2): **PASSED** prior to final Stage 3-only CSS/3D-viewer polish.
- `pnpm test:e2e:stage3`: **PASSED** on fresh local D1 (`desktop 1280×800` + `iPhone 390×844`, zero console/page errors, strict panel `maxRight` overflow check passed, zero unreplaced `{{...}}` placeholders). Real `Knitted_Bauble_Daniel.3mf` uploaded in `826ms` and measured at `89.5 × 87.8 × 98.7 mm · 334,510 tris`.

## Not Yet Active / Pending

- No live Cloudflare Workers, D1 databases, or Google Drive OAuth secrets have been provisioned yet (requires owner approval / setup).
- Stages 4–8 (Interac e-Transfer payment ledger, pickup address release at `ready_for_pickup`, Brevo free email + `ntfy` push notifications, Bambu Lab sync PoC, profitability reports, launch) are pending.

## Next Recommended Antigravity Model

- **Stage 4:** `Orchestrator (Gemini Neon)` (or `Gemini Neon` at `High`; `Gemini Helium` at `High` on trial plans).
