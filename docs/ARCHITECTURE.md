# Architecture — Comox Valley 3D Printing

## System Overview

```text
Customer / Admin Browser (iPhone, iPad, Desktop)
   │  React 19 + Vite 8 SPA (Pacific Studio Vanilla CSS, Light/Dark Mode)
   │  Served as Cloudflare Workers Static Assets + `_headers` CSP/HSTS (0 ms Worker CPU)
   ▼
Cloudflare Worker API (Hono + TypeScript + Zod)   [run_worker_first: ["/api/*"]]
   ├── @cv3dp/core (pricing, inventory, state machine, slicer/OCR, Bambu sync, finance, security)
   ├── Cloudflare D1 (SQLite — migrations 0001–0007, atomic reservation triggers)
   ├── Cloudflare Turnstile (free bot verification on public submissions)
   ├── Private 5 TB Google Drive (customer .stl/.3mf/.obj/.step files; local D1 chunk fallback in dev)
   ├── Brevo Free Email (285/300 soft-cap) + ntfy.sh Free Push Notifications
   └── Optional outbound-only local Bambu Lab read-only bridge (tools/bambu-bridge/)
```

## Workspace Structure

- `packages/core/` — Pure TypeScript domain logic (`zod` only):
  - `defaults.ts` — Default 12 materials, configurable settings, admin-only `FinanceSettings`, policies, and Bambu Lab X2D / A1 Mini specs.
  - `pricing.ts` — Integer-cent CAD quote calculator (multi-plate/copy guards, double-count detection, special-order modes, non-compounded BC GST/PST, deposit capping).
  - `inventory.ts` — Product availability classification, spool allocation planner, and adjustment helpers.
  - `files.ts`, `slicer-parser.ts`, `ocr-parser.ts` — Magic-byte validation, ZIP-bomb ratio guard, Bambu `.gcode.3mf` extraction, and screenshot OCR text parser.
  - `order-state.ts`, `payments.ts` — 22-state order lifecycle, deposit/balance gates, pickup privacy release rule, and payment summary math.
  - `bambu-sync.ts` — Read-only MQTT report normalization, reliability precedence, and sync-health classifier.
  - `finance.ts` — Integer-cent depreciation, electricity, sale-vs-retail filament costing, realized vs. estimated profitability (no double-counting), and BC PST / CRA GST thresholds.
  - `security.ts` — OWASP CSV/XLSX formula-injection sanitizer, safe `Content-Disposition` filename sanitizer, backup snapshot schema/secret-leak validator, and password-change Zod schema.
- `apps/api/` — Cloudflare Worker running Hono:
  - `migrations/0001`–`0007` — Normalized D1 schema with foreign keys and atomic spool reservation triggers.
  - `src/app.ts` — Global API security headers (`nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`, `CSP: default-src 'none'`, HTTPS `HSTS`) and `Cache-Control: no-store` on `/api/admin/*`, `/api/sync/*`, and `/api/public/quotes/*`.
  - `src/lib/` — `crypto.ts` (PBKDF2-SHA256, `DUMMY_PASSWORD_HASH`, fail-closed `getRequiredSessionSecret()`, AES-GCM token encryption), `rate-limit.ts`, `turnstile.ts`, `storage.ts` (Google Drive REST v3 + local D1 chunk fallback), `notifications.ts` (Brevo + `ntfy`), `seed.ts`.
  - `src/routes/` — `public.ts`, `admin.ts` (incl. `Sec-Fetch-Site`/Origin/Referer CSRF checks & `/auth/change-password`), `inventory.ts`, `workbench.ts`, `orders.ts`, `bambu.ts`, `finance.ts`, `backup.ts` (`/security/status`, `/backup/export`, `/backup/verify`).
- `apps/web/` — React 19 + React Router 7 + Vite 8 + Vanilla CSS SPA:
  - `public/_headers` — Static asset security headers (copied to `dist/_headers`).
  - `src/styles/` — Pacific Studio light-first tokens (`tokens.css`, `base.css`, `components.css`; zero TailwindCSS).
  - Lazy-loaded browser features: `ModelPreview3D.tsx` (Three.js), `screenshot-ocr.ts` (Tesseract.js), and multi-sheet `.xlsx` bookkeeping exports (`spreadsheets.ts` sanitized via `sanitizeSpreadsheetCell`).
- `tools/bambu-bridge/` — Zero-dependency outbound-only read-only MQTT bridge and LAN diagnostic probe (`poc-probe.mjs`).
- `scripts/` — `generate-bambu-seed.mjs`, `backup-d1.mjs`, and `verify-backup-restore.mjs`.

## Strict Separation from `Davey Family Homeschool`

- Dedicated GitHub repository (`ddavey6/3DPrintService`).
- Dedicated Wrangler Worker names (`cv3dp-api`, `cv3dp-api-staging`, `cv3dp-api-prod`).
- Dedicated D1 databases (`cv3dp-db-local`, `cv3dp-db-staging`, `cv3dp-db-prod`).
- Dedicated Turnstile widget, `SESSION_SECRET`, admin credentials, Brevo key, `ntfy` topic, and Google Drive folder.
