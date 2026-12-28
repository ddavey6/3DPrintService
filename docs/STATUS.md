# Implementation Status

**Last Updated:** 2026-12-27 (Stage 1 complete & verified locally)
**Active Stage:** Ready for Stage 2 — Filament Catalogue, Physical Spools & Atomic Reservations

## Completed

- **Stage 0 — Research & Architecture:** Approved by owner. Key decisions locked in:
  - Stage 3 file storage: Owner's 5 TB Google Drive (no Cloudflare R2).
  - Domain: Start free on `*.workers.dev` / `*.pages.dev` (`PUBLIC_BASE_URL` configurable for easy custom-domain swap).
  - Push notifications (Stage 4): Free `ntfy` app + Brevo free email.
  - Interactive 3D preview (`.stl`/`.3mf`/`.obj`): Stage 3.
- **Stage 1 — Foundation:** Implemented and verified locally with zero secrets committed:
  - Monorepo scaffold (`packages/core`, `apps/api`, `apps/web`), GitHub Actions CI workflow, and complete docs set.
  - Centralized integer-cent CAD pricing engine, special-order formulas, BC non-compounded GST/PST toggles, deposit capping, external model URL validator, and 22-state order machine.
  - Cloudflare Worker API (Hono + Zod + D1 SQLite) with `0001_initial.sql`, PBKDF2-SHA256 admin login, HttpOnly sessions, CSRF origin validation, D1 rate limiting, Turnstile verification, strict public/private config scrubbing, and immutable versioned pricing snapshots.
  - Vanilla CSS light/dark storefront (`/`, `/estimate`, `/quote`, `/materials`, `/track`, `/policies`) and iPhone-first Admin Dashboard (`/admin`, `/admin/quotes`, `/admin/pricing`, `/admin/printers`, `/admin/settings`).

## Stage 1 Verification Evidence (2026-12-27)

- `pnpm typecheck`: **Passed** (0 errors across `@cv3dp/core`, `@cv3dp/api`, `@cv3dp/web`).
- `pnpm test:unit`: **23 / 23 passed** (`packages/core/tests/pricing.test.ts`, `order-state.test.ts`).
- `pnpm test:api`: **6 / 6 passed** (`apps/api/tests/api.test.ts` — auth, CSRF 403, rate limit 429, privacy scrubbing, Turnstile gate, immutable v1 vs v2 pricing snapshots, audit logs).
- `pnpm build`: **Passed** (`dist/assets/index-*.css` 18.93 kB, `dist/assets/index-*.js` 417.06 kB).
- `pnpm db:migrate:local`: **Passed** (`0001_initial.sql`, 22 commands executed cleanly on local D1 via Wrangler 4.177.0).
- `pnpm test:e2e`: **Passed** (`tests/e2e/stage1.spec.ts` on Desktop `1280×800` & iPhone `390×844` — zero console/page errors, zero horizontal overflow, light/dark toggle, $20/$90 math, server verify, MakerWorld quote submission + tracking lookup, admin login negative/positive, quote status/notes update, pricing v2 update leaving v1 quote snapshot untouched). Screenshots visually inspected.

## Not Yet Active / Pending

- No live Cloudflare Workers or D1 databases have been provisioned or deployed yet (requires owner approval).
- Stages 2–8 (filament catalogue & spools, Google Drive file uploads, 3D viewer, `.3mf`/OCR import, orders/e-Transfer/notifications, Bambu Lab sync PoC, profitability reports, launch) are not yet implemented.

## Next Recommended Antigravity Model

- **Stage 2:** `Orchestrator (Gemini Neon)` (or `Gemini Neon` at `High`; `Gemini Helium` at `High` on trial plans).
