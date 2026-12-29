# AGENTS.md — Comox Valley 3D Printing

Instructions for AI coding agents (**OpenAI Codex / ChatGPT** and **Antigravity**) collaborating on `ddavey6/3DPrintService`.

## Project Overview

- **Business:** **Comox Valley 3D Printing** — home-based custom 3D printing studio in **Courtenay, British Columbia, Canada** (serving the Comox Valley — **local pickup only, no shipping**).
- **Equipment:** Bambu Lab X2D + AMS 2 Pro and Bambu Lab A1 Mini.
- **Currency & Taxes:** All money values use **integer Canadian cents (`CAD`)**. Non-compounded BC PST (`7%`) and GST (`5%`) both default **OFF** until the owner confirms registration thresholds.
- **Owner:** Non-developer who wants plain-English explanations, autonomous execution of coding/testing/docs tasks, and strong safety guardrails.

## Non-Negotiable Safety Rules

1. **\$0 Spend Guardrail:**
   - Stay strictly on free tiers: GitHub Free, Cloudflare Workers Free + Static Assets + D1 Free, Cloudflare Workers Builds Free (3,000 build min/month), Turnstile Free, free `*.workers.dev` URLs, owner's existing 5 TB Google Drive (REST v3), Brevo Free (285/300 daily soft-cap), and `ntfy.sh`.
   - **NEVER** activate paid Cloudflare plans, Cloudflare R2, paid AI/vision APIs, paid notification providers, or purchase domains without explicit owner approval.
2. **Strict Infrastructure Isolation:**
   - **NEVER** touch, access, modify, or deploy **`Davey Family Homeschool`** or any repository, Worker, D1 database, or resource outside `ddavey6/3DPrintService`, `cv3dp-api-staging`, and `cv3dp-db-staging`.
   - **NEVER** deploy `cv3dp-api-prod` or modify production resources without explicit owner approval.
3. **Secrets, Privacy & Staging Lock Protection:**
   - This repository is currently **public** on GitHub. **NEVER** commit `.dev.vars`, API tokens, passwords, Google Drive credentials/folder IDs, Cloudflare account IDs, email secrets, or real customer PII.
   - **NEVER** remove or weaken:
     - `siteAccessGateMiddleware` (`SITE_ACCESS_PASSWORD`) in `apps/api/src/lib/site-gate.ts` and `apps/api/src/app.ts`
     - `run_worker_first = true` and `preview_urls = false` under `[env.staging]` in `apps/api/wrangler.toml`
     - Fail-closed `getRequiredSessionSecret()` in `apps/api/src/lib/crypto.ts`
     - CSRF checks (`Sec-Fetch-Site` + `Origin` + `Referer`), constant-time password verification, D1 rate limiting, or secret-free backup validation (`packages/core/src/security.ts`)
     - Server-side authoritative pricing and deposit gates (never trust client-supplied totals, payment statuses, or inventory values)
4. **Cloudflare Workers Runtime Rule:**
   - **NEVER** assign bare global `fetch` to a class property (e.g. `this.fetchFn = fetch`). Always wrap it as `(input, init) => fetch(input, init)` to avoid Cloudflare Workers `Illegal invocation` runtime errors.
5. **Design System Rule:**
   - Preserve the **"Pacific Studio"** light-first Vanilla CSS design system documented in `docs/DESIGN_SYSTEM.md` (coastal palette, `Outfit` + `Plus Jakarta Sans` + `JetBrains Mono`, light/dark tokens, large mobile touch targets).
   - Do **not** add TailwindCSS or revert to a dark, blocky layout.

## Monorepo Layout

- `packages/core` (`@cv3dp/core`) — Shared integer-cent pricing/deposit/BC tax engine, 22-state order machine, file/ZIP-bomb/slicer/OCR parsers, Bambu Lab MQTT normalizer, finance/tax-threshold engine, and security/backup validators.
- `apps/api` (`@cv3dp/api`) — Cloudflare Workers API (`Hono` + `Zod` + `D1` SQLite, migrations `0001`–`0007`), SPA static asset serving, admin auth + password rotation, Google Drive REST v3 storage adapter, Brevo + `ntfy` notifications, Bambu bridge endpoints, backup/verify routes.
- `apps/web` (`@cv3dp/web`) — Mobile-first React 19 + Vite 8 SPA with Vanilla CSS (`apps/web/public/_headers` copies CSP/HSTS headers into `dist/_headers`).
- `tools/bambu-bridge/` — Optional zero-dependency read-only outbound LAN MQTT bridge and PoC probe.
- `scripts/` — D1 backup and restore verification drills (`backup-d1.mjs`, `verify-backup-restore.mjs`).
- `tests/e2e/` — Playwright end-to-end suites (`stage1.spec.ts`–`stage7.spec.ts`).
- `docs/` — Architecture, schema, deployment, security audit, decision log, current status, and AI collaboration guide.

## Environment & Verification Commands

- **Runtime:** Node.js `>= 22`, `pnpm 12.21.0`
- **Setup (Codex Cloud / fresh container):**
  ```bash
  pnpm install --frozen-lockfile
  ```
- **Required verification before opening/merging a PR (mirrors `.github/workflows/ci.yml`):**
  ```bash
  pnpm run verify:ci
  ```
  *(Runs `pnpm typecheck`, `pnpm test:unit`, `pnpm test:api`, backup/restore drill `--skip-wrangler`, and `pnpm build`.)*
- **Additional checks when changing relevant areas:**
  - `pnpm test:backup` — full backup/restore drill including real local Wrangler D1 export
  - `pnpm --filter @cv3dp/api exec wrangler deploy --dry-run --env staging` — verify staging Worker bundle
  - `pnpm test:e2e` through `pnpm test:e2e:stage7` — Playwright browser suites (when Chromium is available)
- **Database migrations:**
  - When adding a migration under `apps/api/migrations/`, run `pnpm run db:migrate:staging` before deploying to staging (note this requires Cloudflare credentials and only runs when explicitly authorized).
- **Staging deploy command:**
  - `pnpm run deploy:staging` (deploys **only** `cv3dp-api-staging`; never touches production).

## Multi-Agent Workflow (ChatGPT/Codex + Antigravity)

- Always work on a **feature branch** and open a **Pull Request** targeting `main`. Never force-push `main`.
- Keep changes small, focused, and verified with `pnpm run verify:ci`.
- Update `docs/STATUS.md` and `docs/DECISION_LOG.md` whenever you change architecture, pricing/business rules, database schema, or deployment configuration so the next agent starts with accurate context.
- See `docs/AI_COLLABORATION.md` for full setup details.

## Code Review Rules

When reviewing pull requests (including automated `@codex review`), flag P0/P1 issues for:

- **Zero-billing violations:** Any addition of paid SDKs, Cloudflare R2 bindings, paid AI APIs, or paid hosting changes.
- **Secrets or PII exposure:** Committed passwords, tokens, keys, `.dev.vars`, Cloudflare account IDs, Google Drive IDs, or real customer data; any export/backup leaking `password_hash`, `token_hash`, `public_token_enc`, `public_token_hash`, or `data_base64`.
- **Auth, CSRF & staging-lock regressions:** Weakening `siteAccessGateMiddleware`, `run_worker_first = true` or `preview_urls = false` on `[env.staging]`, `getRequiredSessionSecret()`, `isAllowedOrigin`, rate limits, deposit/balance gates, or server-side pricing recalculation.
- **Isolation breaches:** Any reference to `Davey Family Homeschool` or unintended `cv3dp-api-prod` deployment changes.
- **Financial & spreadsheet bugs:** Floating-point dollar math instead of integer cents, double-counting failed-print contingency with actual waste, compounding BC PST on top of GST, or bypassing `sanitizeSpreadsheetCell` on CSV/XLSX exports.
- **Workers runtime errors:** Unwrapped global `fetch` references (`this.fetchFn = fetch`) or Node-only APIs imported into `apps/api`.
- **Migration safety:** Destructive SQL changes or new migrations without documenting the staging migration requirement.
