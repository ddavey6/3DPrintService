## Summary

<!-- Briefly describe what changed and why. -->

## Owner Safety Checklist

- [ ] **\$0 spend:** No paid Cloudflare plans, R2 bindings, paid APIs, paid AI services, or domains added.
- [ ] **Strict isolation:** `Davey Family Homeschool` and `cv3dp-api-prod` are untouched.
- [ ] **No secrets or PII:** No `.dev.vars`, tokens, passwords, Google Drive IDs, Cloudflare account IDs, or real customer data committed.
- [ ] **Staging lock intact:** `SITE_ACCESS_PASSWORD` gate, `run_worker_first = true`, and `preview_urls = false` remain enabled on `[env.staging]`.

## Verification Checklist

- [ ] `pnpm run verify:ci` passes (`typecheck`, unit tests, API tests, backup/restore drill, `pnpm build`).
- [ ] **D1 migration note:** Does this PR add a file under `apps/api/migrations/`?
  - [ ] No new migrations
  - [ ] Yes — run `pnpm run db:migrate:staging` before deploying to staging
