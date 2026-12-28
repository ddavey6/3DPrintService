# Deployment Guide (Cloudflare Workers Free + D1 Free)

> **Zero-Spend Policy:** Do NOT deploy or purchase a domain without the owner's explicit approval. Every step below stays strictly inside Cloudflare's Free plan with **no credit card required** and completely separate from `Davey Family Homeschool`.

## Staging & Production Isolation

| Resource | Staging | Production |
|---|---|---|
| Worker Name | `cv3dp-api-staging` | `cv3dp-api-prod` |
| D1 Database | `cv3dp-db-staging` | `cv3dp-db-prod` |
| Turnstile Widget | Separate widget (`cv3dp-staging`) | Separate widget (`cv3dp-prod`) |
| Secrets | Distinct `SESSION_SECRET`, `ADMIN_BOOTSTRAP_*` | Distinct `SESSION_SECRET`, `ADMIN_BOOTSTRAP_*` |

## First-Time Deployment Steps (Future — After Owner Approval)

1. Authenticate Wrangler locally or connect `ddavey6/3DPrintService` in Cloudflare Dashboard.
2. Create isolated D1 databases:
   ```bash
   npx wrangler d1 create cv3dp-db-staging
   npx wrangler d1 create cv3dp-db-prod
   ```
   Replace the placeholder `database_id` values inside `apps/api/wrangler.toml`.
3. Create free Cloudflare Turnstile widgets (one per environment) and set `TURNSTILE_SITE_KEY` (public) and `TURNSTILE_SECRET_KEY` (secret).
4. Set required secrets (never commit these to Git):
   ```bash
   npx wrangler secret put SESSION_SECRET --env staging
   npx wrangler secret put ADMIN_BOOTSTRAP_EMAIL --env staging
   npx wrangler secret put ADMIN_BOOTSTRAP_PASSWORD --env staging
   npx wrangler secret put TURNSTILE_SECRET_KEY --env staging
   ```
5. Apply D1 migrations:
   ```bash
   npx wrangler d1 migrations apply cv3dp-db-staging --env staging --remote
   ```
6. Build & deploy:
   ```bash
   pnpm build
   npx wrangler deploy --env staging
   ```
7. **Swapping to a Custom Domain Later (~5 min):**
   - Add domain in Cloudflare DNS -> Workers Custom Domains -> attach to `cv3dp-api-prod`.
   - Update `PUBLIC_BASE_URL` in `apps/api/wrangler.toml` (`[env.production.vars]`) and redeploy.
   - Add the new hostname to the Cloudflare Turnstile widget.
   - Zero application code changes required.
