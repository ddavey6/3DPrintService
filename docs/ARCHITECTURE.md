# Architecture — Comox Valley 3D Printing

## System Overview

```text
Customer / Admin Browser (iPhone, iPad, Desktop)
   │  React 19 + Vite SPA (Vanilla CSS, Light/Dark Mode)
   │  Served as Cloudflare Workers Static Assets (0 ms Worker CPU)
   ▼
Cloudflare Worker API (Hono + TypeScript + Zod)   [run_worker_first: ["/api/*"]]
   ├── @cv3dp/core (shared pricing, deposit, tax, URL validation, 22-state machine)
   ├── Cloudflare D1 (SQLite — cv3dp-db-staging / cv3dp-db-prod)
   ├── Cloudflare Turnstile (free bot verification on public submissions)
   ├── [Stage 3] Private 5 TB Google Drive (customer .stl/.3mf/.obj/.step files)
   ├── [Stage 4] Brevo Free Email + ntfy.sh Free Push Notifications
   └── [Stage 5] Optional outbound-only local Bambu Lab read-only bridge
```

## Workspace Structure

- `packages/core/` — Pure TypeScript domain logic with zero runtime dependencies besides `zod`:
  - `src/defaults.ts` — Default 12 materials, pricing rules, configurable settings, policies, and Bambu Lab X2D / A1 Mini specs.
  - `src/pricing.ts` — Integer-cent CAD quote calculator with multi-plate/copy guards, double-count detection, special-order modes, BC non-compounded GST/PST, deposit capping, and reserve planning metadata.
  - `src/order-state.ts` — 22-state order lifecycle, allowed transitions, deposit gate, and customer-friendly label mapping.
  - `src/schemas.ts` — Zod validation schemas and `validateExternalModelUrl()` SSRF/protocol filter.
- `apps/api/` — Cloudflare Worker running Hono:
  - `migrations/0001_initial.sql` — Normalized D1 schema with foreign keys (`ON DELETE RESTRICT` on pricing snapshots) and indexes to minimize D1 rows read.
  - `src/lib/crypto.ts` — Web Crypto PBKDF2-SHA256 (`100,000` iterations, 16-byte random salt, constant-time compare), SHA-256 hashing, 32-byte URL-safe token generation.
  - `src/lib/rate-limit.ts` — D1-backed fixed-window rate limiter.
  - `src/lib/turnstile.ts` — Server-side Cloudflare Turnstile check (bypassable only when `ENVIRONMENT === 'local' && TURNSTILE_BYPASS_LOCAL === 'true'`).
  - `src/lib/seed.ts` — Idempotent defaults & bootstrap admin seeding.
  - `src/routes/public.ts` — Allowlisted public config, server-authoritative estimate, rate-limited quote submission, and token-based private tracking lookup.
  - `src/routes/admin.ts` — Session-authenticated + CSRF Origin-checked admin endpoints for dashboard, quotes, versioned pricing rules, printers, settings, and audit logs.
- `apps/web/` — React 19 + React Router 7 + Vite 8 + Vanilla CSS SPA:
  - `src/styles/` — `tokens.css`, `base.css`, `components.css` (Light Warm Alabaster & Dark Slate themes with Spruce Teal and Filament Copper accents; zero TailwindCSS).
  - `src/pages/` — Public storefront pages + iPhone-first Admin dashboard pages.

## Why Static SPA + Hono Worker?

Cloudflare Workers Free caps dynamic requests at **10 ms CPU time / request** and **100,000 requests/day**. Serving the React SPA via Workers Static Assets handles page loads at **0 ms Worker CPU** with unlimited requests, while Hono + Web Crypto PBKDF2 keeps API requests compact, fast, and safely inside free-tier limits. Client-side 3D rendering, `.gcode.3mf` parsing, and screenshot OCR (Stage 3) will also execute in the browser so server compute stays near zero.

## Strict Separation from `Davey Family Homeschool`

- Dedicated GitHub repository (`ddavey6/3DPrintService`).
- Dedicated Wrangler Worker names (`cv3dp-api`, `cv3dp-api-staging`, `cv3dp-api-prod`).
- Dedicated D1 databases (`cv3dp-db-local`, `cv3dp-db-staging`, `cv3dp-db-prod`).
- Dedicated Turnstile widget, `SESSION_SECRET`, admin credentials, and Google Drive folder.
