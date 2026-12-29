# Comox Valley 3D Printing

Custom 3D printing website and business management platform for a home-based studio in **Courtenay, British Columbia, Canada** (serving the Comox Valley — local pickup only, no shipping).

> **Current Status:** Stages **0–7** complete and **Staging (`cv3dp-api-staging`) is live** with password protection and private Google Drive storage verified (**\$0 spent**). Production (`cv3dp-api-prod`) is intentionally **not** deployed yet and awaits explicit owner approval. See [AGENTS.md](AGENTS.md), [docs/AI_COLLABORATION.md](docs/AI_COLLABORATION.md), and [docs/LAUNCH_CHECKLIST.md](docs/LAUNCH_CHECKLIST.md).

## Architecture Overview

- **Monorepo (`pnpm` workspaces):**
  - `packages/core` (`@cv3dp/core`) — Integer-cent CAD pricing/deposit/BC tax engine, 22-state order machine, file/ZIP-bomb/slicer/OCR parsers, Bambu Lab read-only MQTT normalizer, financial/tax-threshold engine, and Stage 7 security utilities (`sanitizeSpreadsheetCell`, `sanitizeDownloadFilename`, backup snapshot validator).
  - `apps/api` — Cloudflare Workers API (`Hono` + `Zod` + `D1` SQLite, migrations `0001`–`0007`) serving static SPA assets (`dist/_headers` CSP/HSTS), PBKDF2-SHA256 admin auth + password rotation, fail-closed `SESSION_SECRET`, CSRF (`Sec-Fetch-Site`/`Origin`/`Referer`), D1 rate limiting, Turnstile verification, private Google Drive uploads, Brevo + `ntfy` notifications, read-only Bambu bridge endpoints, and secret-free JSON backup/verify endpoints.
  - `apps/web` — Mobile-first React 19 + Vite 8 SPA styled with **Pacific Studio** light/dark Vanilla CSS (lazy Three.js 3D preview, lazy Tesseract.js OCR, 6-sheet Excel bookkeeping export, iPhone-first owner admin).
  - `tools/bambu-bridge/` — Optional zero-dependency outbound-only read-only MQTT bridge and LAN PoC probe (`poc-probe.mjs`; physical hardware check deferred by owner).
- **Zero-Billing Safeguards:** GitHub Free + Cloudflare Workers Free + D1 Free + Turnstile Free + free `*.workers.dev` start + 5 TB Google Drive uploads (no R2) + Brevo Free (285/300 soft-cap) + `ntfy.sh` free push.
- **Strict Isolation:** Dedicated repo (`ddavey6/3DPrintService`), dedicated Worker names (`cv3dp-api-staging` / `cv3dp-api-prod`), and dedicated D1 databases (`cv3dp-db-staging` / `cv3dp-db-prod`). Completely separate from `Davey Family Homeschool`.

## Local Development Quick Start

```bash
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
# Edit apps/api/.dev.vars with a local SESSION_SECRET (24+ chars) and admin password
pnpm db:migrate:local
pnpm build
pnpm dev
```

For frontend hot-reloading alongside the local API:

```bash
pnpm dev:web
```

## Verification Commands

```bash
pnpm typecheck
pnpm test:unit
pnpm test:api
pnpm test:backup
pnpm build
pnpm test:e2e
pnpm test:e2e:stage2
pnpm test:e2e:stage3
pnpm test:e2e:stage4
pnpm test:e2e:stage5
pnpm test:e2e:stage6
pnpm test:e2e:stage7
```

See [docs/TESTING.md](docs/TESTING.md) for details on running unit, API integration, backup/restore drills, and all 7 Playwright E2E suites.

## Documentation

- [Requirements](docs/REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Design System](docs/DESIGN_SYSTEM.md)
- [Database Schema](docs/SCHEMA.md)
- [Google Drive Private Storage](docs/STORAGE_GOOGLE_DRIVE.md)
- [Notifications (Brevo + ntfy)](docs/NOTIFICATIONS.md)
- [Bambu Lab Read-Only Sync](docs/BAMBU_SYNC.md)
- [Finance, Profit & Tax Reports](docs/FINANCE_AND_REPORTS.md)
- [Security Audit (Stage 7)](docs/SECURITY_AUDIT.md)
- [Backup & Recovery](docs/BACKUP_RECOVERY.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Launch Checklist](docs/LAUNCH_CHECKLIST.md)
- [Development Roadmap](docs/ROADMAP.md)
- [Current Status](docs/STATUS.md)
- [Testing Guide](docs/TESTING.md)
- [Known Limitations](docs/KNOWN_LIMITATIONS.md)
- [Decision Log](docs/DECISION_LOG.md)
- [AI Agent Instructions (AGENTS.md)](AGENTS.md)
- [AI Co-Editing Guide (ChatGPT / Codex + Antigravity)](docs/AI_COLLABORATION.md)
