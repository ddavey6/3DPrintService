# Testing Guide

## Test Layers

1. **Unit Tests (`packages/core`) — Vitest**
   - Command: `pnpm test:unit`
   - Covers: 12 default materials, spec worked examples ($20 and $90), multi-plate & multi-copy handling (including `quantitiesAlreadyMultiplied`), double-count detection (`totalGrams` vs component sum), minimum order floor, rush surcharge, CAD/finishing services, special-order procurement formulas (including `$22.99` spool / `100g` = `$20.69` surcharge / `$40.69` total), discounts, non-compounded GST & BC PST, deposit rules & capping, `PROCUREMENT_EXCEEDS_TOTAL` warning, inventory reserve planning grams, external URL SSRF/protocol validation, and 22-state order transitions.
2. **API Integration Tests (`apps/api`) — Vitest + Node 22 `node:sqlite` D1 Adapter**
   - Command: `pnpm test:api`
   - Runs `migrations/0001_initial.sql` against an in-memory SQLite DB matching D1's prepared statement / batch API.
   - Covers: health check, strict public config scrubbing (no private pickup address or e-Transfer email), server-authoritative estimate calculation, quote creation validation (IP rights, policy consent, unsafe URL rejection), Turnstile gate, rate limiting (`429`), tracking token SHA-256 lookup & privacy, admin PBKDF2 login/logout/auth rejection (`401`), CSRF origin rejection (`403`), immutable pricing rule versioning (v2 update does not alter v1 quote snapshot), settings persistence, and audit logging.
3. **Browser End-to-End Tests (`tests/e2e/stage1.spec.ts`) — `playwright-core` + System Chrome**
   - Starts built SPA + API via `wrangler dev --local` on a local port, executes real browser flows across Desktop (`1280×800`) and iPhone (`390×844`) viewports, checks zero console/page errors, zero horizontal overflow, light/dark theme toggle, estimate math, MakerWorld quote submission + tracking link lookup, admin login rejection & success, quote review & notes, and pricing versioning immutability.

## Running Everything

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm db:migrate:local
pnpm test:e2e
```
