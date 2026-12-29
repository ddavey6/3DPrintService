# Deployment Guide (Cloudflare Workers Free + D1 Free)

> **Zero-Spend Policy:** Do NOT deploy or purchase a domain without the owner's explicit approval. Every step below stays strictly inside Cloudflare's Free plan with **no credit card required** and completely separate from `Davey Family Homeschool`. See [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md) for the plain-English pre-launch checklist.

## Staging & Production Isolation

| Resource | Staging | Production |
|---|---|---|
| Worker Name | `cv3dp-api-staging` | `cv3dp-api-prod` |
| D1 Database | `cv3dp-db-staging` | `cv3dp-db-prod` |
| Turnstile Widget | Separate widget (`cv3dp-staging`) | Separate widget (`cv3dp-prod`) |
| Secrets | Distinct `SESSION_SECRET` (24+ chars, fail-closed!), `ADMIN_BOOTSTRAP_*`, `GOOGLE_DRIVE_*`, `BREVO_*`, `NTFY_TOPIC` | Brand-new distinct secrets (never reuse staging) |

## First-Time Deployment Steps (Only After Owner Approval)

1. Authenticate Wrangler locally or connect `ddavey6/3DPrintService` in Cloudflare Dashboard.
2. Create isolated D1 databases:
   ```bash
   npx wrangler d1 create cv3dp-db-staging
   npx wrangler d1 create cv3dp-db-prod
   ```
   Replace the placeholder `database_id` values inside `apps/api/wrangler.toml`.
3. Create free Cloudflare Turnstile widgets (one per environment) and set `TURNSTILE_SITE_KEY` (public var) and `TURNSTILE_SECRET_KEY` (secret). Ensure `TURNSTILE_BYPASS_LOCAL = "false"`.
4. Set required secrets (never commit these to Git):
   ```bash
   npx wrangler secret put SESSION_SECRET --env staging
   npx wrangler secret put ADMIN_BOOTSTRAP_EMAIL --env staging
   npx wrangler secret put ADMIN_BOOTSTRAP_PASSWORD --env staging
   npx wrangler secret put TURNSTILE_SECRET_KEY --env staging
   # Optional free storage & notification secrets (see STORAGE_GOOGLE_DRIVE.md & NOTIFICATIONS.md):
   npx wrangler secret put GOOGLE_DRIVE_CLIENT_ID --env staging
   npx wrangler secret put GOOGLE_DRIVE_CLIENT_SECRET --env staging
   npx wrangler secret put GOOGLE_DRIVE_REFRESH_TOKEN --env staging
   npx wrangler secret put GOOGLE_DRIVE_FOLDER_ID --env staging
   npx wrangler secret put BREVO_API_KEY --env staging
   npx wrangler secret put BREVO_SENDER_EMAIL --env staging
   npx wrangler secret put NTFY_TOPIC --env staging
   ```
5. Apply D1 migrations (`0001`–`0007`):
   ```bash
   npx wrangler d1 migrations apply cv3dp-db-staging --env staging --remote
   ```
6. Build (copies `apps/web/public/_headers` CSP/HSTS into `dist/_headers`) & deploy:
   ```bash
   pnpm build
   npx wrangler deploy --env staging
   ```
7. **Swapping to a Custom Domain Later (~5 min):**
   - Add domain in Cloudflare DNS → Workers Custom Domains → attach to `cv3dp-api-prod`.
   - Update `PUBLIC_BASE_URL` in `apps/api/wrangler.toml` (`[env.production.vars]`) and redeploy.
   - Add the new hostname to the Cloudflare Turnstile widget.
   - Zero application code changes required.

## Automatic Staging Deploys (Cloudflare Workers Builds — Free Tier)

To auto-deploy every PR merged to `main` onto `cv3dp-api-staging` (staying inside Cloudflare's free `3,000` build minutes/month):

1. Open **Cloudflare Dashboard → Workers & Pages → `cv3dp-api-staging` → Settings → Build → Connect**.
2. Authorize **only** `ddavey6/3DPrintService` (never select unrelated repositories).
3. Configure:
   - **Production branch:** `main`
   - **Root directory:** `/`
   - **Build command:** `pnpm build`
   - **Deploy command:** `pnpm run deploy:staging`
   - **Non-production / Preview branch builds:** **OFF** *(avoids publishing extra un-gated PR preview URLs)*
4. When a PR adds a new D1 migration under `apps/api/migrations/`, run `pnpm run db:migrate:staging` before verifying the updated Worker on staging. See [AI_COLLABORATION.md](AI_COLLABORATION.md) for the full ChatGPT/Codex + Antigravity workflow.
