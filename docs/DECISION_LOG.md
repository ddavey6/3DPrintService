# Decision Log

| Date | Decision | Rationale |
|---|---|---|
| 2026-12-27 | **Cloudflare Workers + Static Assets + D1 Free** (no Vercel) | Vercel Hobby prohibits commercial use. Cloudflare Free permits small commercial sites (no direct card processing) and hard-stops on free limits without surprise billing. Static SPA avoids hitting the 10 ms CPU/request Worker limit. |
| 2026-12-27 | **5 TB Google Drive for Stage 3 file storage** (skip Cloudflare R2) | Owner already has Google AI Pro (5 TB) and wants zero risk of automated R2 billing on the card attached to their account for `Davey Family Homeschool`. |
| 2026-12-27 | **Start on free `*.workers.dev` / `*.pages.dev`** | Keeps launch cost at $0. `PUBLIC_BASE_URL` config allows swapping to a custom `.ca` domain in ~5 minutes later with zero code changes. |
| 2026-12-27 | **Vanilla CSS design system (no TailwindCSS)** | Maximum control, zero build complexity, tiny CSS payload, full light/dark tokens, strictly honors workspace web development guidelines. |
| 2026-12-27 | **Web Crypto PBKDF2-SHA256 for admin auth** | Native hardware-accelerated Worker crypto stays well under Workers Free 10 ms CPU limit, unlike pure-JS `bcrypt`. |
| 2026-12-27 | **Integer CAD cents everywhere in `@cv3dp/core` and DB** | Eliminates floating-point rounding bugs in quotes, deposits, discounts, special-order surcharges, and BC taxes. |
| 2026-12-27 | **Non-compounded BC PST (7%) & GST (5%), both default OFF** | Matches BC sales tax rules (PST does not apply on top of GST) and avoids charging tax before owner verifies BC PST $10k small-seller and CRA GST $30k registration status. |
| 2026-12-27 | **Interactive 3D preview (`.stl`/`.3mf`/`.obj`) in Stage 3** | Owner confirmed interest; lazy-loading Three.js keeps initial page loads instant. |
| 2026-12-27 | **Free `ntfy` app + Brevo Free for Stage 4 alerts** | Zero credit card, zero cost, hard-capped free tiers. |
| 2026-12-27 | **Bambu Lab sync deferred to Stage 5 PoC** | Authorization control firmware, LAN-only `ams_mapping` catch, and AMS `remain` ±25–70 g drift require live testing on owner's X2D/A1 Mini before depending on them. |
| 2026-12-28 | **Realized profit uses actual failed-print waste only (no contingency double-count)** | Quoting keeps an estimated 15% failure contingency, while realized period profitability sets `contingencyCents: 0` so actual waste and contingency are never double-counted. |
| 2026-12-28 | **Fail-closed `SESSION_SECRET`, secret-free JSON backups & formula-safe exports (Stage 7)** | Prevents accidental deployment with a dev salt, ensures downloadable JSON snapshots never leak password/session/tracking tokens, and protects Excel/LibreOffice bookkeeping exports from OWASP formula injection. |
| 2026-12-28 | **Password-gated staging Worker (`SITE_ACCESS_PASSWORD`) + direct Dashboard admin password bootstrap** | `run_worker_first = true` and `preview_urls = false` on `[env.staging]` keep every staging page, asset, and API route locked with `noindex, nofollow`. Owner sets `ADMIN_BOOTSTRAP_PASSWORD` directly in Cloudflare Dashboard and removes it after first login so no chat or build VM ever sees the permanent owner password. |
| 2026-12-28 | **Shared multi-agent workflow (`AGENTS.md`, PR template, `verify:ci`/`deploy:staging` scripts)** | Enables safe co-editing from both ChatGPT/Codex and Antigravity against `ddavey6/3DPrintService` with explicit zero-billing, isolation, Workers `fetch` wrapper, and security PR review rules. |
