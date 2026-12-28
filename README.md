# Comox Valley 3D Printing

Custom 3D printing website and business management platform for a home-based studio in **Courtenay, British Columbia, Canada** (serving the Comox Valley — local pickup only, no shipping).

> **Current Status:** Stage 1 (Foundation) implemented and verified locally. Live Cloudflare deployment is intentionally **not** activated yet and awaits explicit owner approval.

## Architecture Overview

- **Monorepo (`pnpm` workspaces):**
  - `packages/core` — Centralized pricing, deposit, BC tax (non-compounded GST/PST), special-order surcharge, external URL validation, and 22-state order machine. Shared directly by the frontend and API.
  - `apps/api` — Cloudflare Workers API (`Hono` + `Zod` + `D1` SQLite) with static SPA asset serving, PBKDF2-SHA256 admin auth, HttpOnly sessions, D1-backed rate limiting, Turnstile verification, and immutable versioned pricing snapshots.
  - `apps/web` — Mobile-first React 19 + Vite SPA styled with Vanilla CSS (light & dark themes, no Tailwind).
- **Zero-Billing Safeguards:** GitHub Free + Cloudflare Workers Free + D1 Free + Turnstile Free + free `*.workers.dev` / `*.pages.dev` subdomain. Stage 3 customer file uploads will use the owner's 5 TB Google Drive (no Cloudflare R2 required).
- **Strict Isolation:** Dedicated repo (`ddavey6/3DPrintService`), dedicated Worker names (`cv3dp-api-staging` / `cv3dp-api-prod`), and dedicated D1 databases (`cv3dp-db-staging` / `cv3dp-db-prod`). Completely separate from `Davey Family Homeschool`.

## Local Development Quick Start

```bash
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
# Edit apps/api/.dev.vars with a local SESSION_SECRET and admin bootstrap password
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
pnpm build
pnpm test:e2e
```

See [docs/TESTING.md](docs/TESTING.md) for details on running unit, API integration, and browser end-to-end tests.

## Documentation

- [Requirements](docs/REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database Schema](docs/SCHEMA.md)
- [Development Roadmap](docs/ROADMAP.md)
- [Current Status](docs/STATUS.md)
- [Testing Guide](docs/TESTING.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Backup & Recovery](docs/BACKUP_RECOVERY.md)
- [Known Limitations](docs/KNOWN_LIMITATIONS.md)
- [Decision Log](docs/DECISION_LOG.md)
