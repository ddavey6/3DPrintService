# Launch Checklist — Comox Valley 3D Printing

Plain-English checklist for taking your website live **only when you explicitly approve**. Password-protected **Staging** (`cv3dp-api-staging`) is live with **\$0 spent**, **Production** (`cv3dp-api-prod`) is still inactive, and **Davey Family Homeschool** has not been touched.

## 1. Zero-Billing & Account Safety Check
- [ ] Keep **Davey Family Homeschool** completely separate — never reuse its Worker, D1 database, Turnstile widget, or secrets.
- [ ] Do **not** enable Cloudflare R2 (use your existing **5 TB Google Drive** folder per [STORAGE_GOOGLE_DRIVE.md](STORAGE_GOOGLE_DRIVE.md)).
- [ ] Start on the free `*.workers.dev` URL (no domain purchase required; easy to swap to a custom `.ca` domain later in ~5 minutes).
- [ ] Confirm Brevo email is on the **Free** plan (300 emails/day; app automatically soft-caps at **285/day**).
- [ ] Confirm `ntfy.sh` uses a long random unguessable topic name (free iPhone app, no credit card).

## 2. Courtenay / BC Business & Tax Confirmations (Owner To Verify)
*(Informational reminders — confirm with City of Courtenay / BC Ministry of Finance / CRA / an accountant.)*
- [ ] **City of Courtenay home-based business licence** & zoning requirements.
- [ ] **BC PST (7%):** Currently defaulted **OFF**. Confirm whether your annual sales exceed the \$10,000 small-seller threshold (monitored automatically in **Reports & Tax**).
- [ ] **Federal GST (5%):** Currently defaulted **OFF**. Confirm whether you exceed the \$30,000 small-supplier threshold over four consecutive calendar quarters (monitored in **Reports & Tax**).
- [ ] **Home/business insurance & product liability** coverage for custom printed items.
- [ ] **Policies page copy:** Review deposits, cancellations/refunds (BC BPCPA), 14-day local pickup deadline, and prohibited safety-critical parts in **Admin → Settings**.

## 3. Staging Setup (Recommended First Live Test — Free)
- [x] Approve creating isolated D1 database `cv3dp-db-staging` and Worker `cv3dp-api-staging` (see [DEPLOYMENT.md](DEPLOYMENT.md)).
- [ ] Create free Cloudflare Turnstile widget for the staging hostname and set `TURNSTILE_SECRET_KEY`.
- [x] Set core staging secrets: `SESSION_SECRET`, `SITE_ACCESS_PASSWORD`, `ADMIN_BOOTSTRAP_EMAIL`, `GOOGLE_DRIVE_*`, and bootstrap owner admin account directly in Cloudflare Dashboard (temporary `ADMIN_BOOTSTRAP_PASSWORD` removed).
- [ ] Set optional free staging notification secrets: `BREVO_*` (285/day soft-cap) and `NTFY_TOPIC`.
- [x] Run migrations `0001`–`0007` on `cv3dp-db-staging` and deploy `cv3dp-api-staging` (`run_worker_first = true`, `preview_urls = false`).
- [ ] Import real filament spools into **Admin → Inventory** (replacing test/empty stock).
- [ ] Calibrate quote workbench with a real Bambu Studio X2D `.gcode.3mf` export and slicing screenshot.
- [ ] Smoke-test from your **iPhone** (quote submission, `.stl` preview, admin workbench, e-Transfer deposit, pickup release, email + `ntfy` alert, backup export/verify).

## 4. Production Launch (After Staging Passes & You Approve)
- [ ] Create isolated `cv3dp-db-prod` and `cv3dp-api-prod` with **brand-new** secrets (do not copy staging secrets).
- [ ] Apply migrations `0001`–`0007` on `cv3dp-db-prod` and deploy `cv3dp-api-prod`.
- [ ] Enter your real **private pickup address**, **Interac e-Transfer email**, **contact email/phone**, and **actual filament spool inventory** in Admin.
- [ ] Save your first SQL backup (`node scripts/backup-d1.mjs --env production`) and JSON backup (**Settings → Download Studio Backup**) to a private Drive folder or password manager.
- [ ] Rotate your owner password via **Settings → Rotate Owner Password** if desired.

## 5. Optional (Anytime Later)
- [ ] Run the 2-minute read-only Bambu Lab LAN check (`node tools/bambu-bridge/poc-probe.mjs`) against your X2D + AMS 2 Pro and A1 Mini (see [BAMBU_SYNC.md](BAMBU_SYNC.md)).
- [ ] Add a custom `.ca` domain in Cloudflare DNS → Workers Custom Domains and update `PUBLIC_BASE_URL`.
- [ ] Explore Stage 8 enhancements (Passkeys/Face ID, automatic online slicing, additional printers, Stripe/Square online payments).
