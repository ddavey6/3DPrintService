# Notifications Setup Guide (Free Tier — Brevo + ntfy.sh)

Comox Valley 3D Printing sends transactional emails and iPhone push notifications at **\$0/month** using two free services called directly via Cloudflare Workers `fetch()` (zero heavy SDKs, zero paid plans).

The entire platform works safely even when secrets are not yet configured: unsent notifications are logged as `skipped_unconfigured` in `/admin/notifications` and never fail quote submissions or order updates.

## 1. Brevo Free — Transactional Email (300 emails/day free)

1. Sign up at [https://www.brevo.com](https://www.brevo.com) on the **Free** plan (**300 emails/day**, no credit card required).
2. Verify your sender email address (for example, your business Gmail/iCloud or custom domain email once you have one).
3. Create an API key under **SMTP & API → API Keys**.
4. Configure these Worker secrets (local `.dev.vars` for testing; `wrangler secret put` for staging/prod — **never** commit them to Git):
   - `BREVO_API_KEY` — your Brevo v3 API key
   - `BREVO_SENDER_EMAIL` — your verified sender email address
   - `BREVO_SENDER_NAME` — optional display name (defaults to `Comox Valley 3D Printing`)
   - `ADMIN_NOTIFICATION_EMAIL` — owner email address for new-quote, accepted-quote, pickup-request, print-failed, and low-stock alerts

### Free-Tier Safety Guardrail

- Brevo Free allows **300 emails/day**.
- The Worker checks `notification_logs` (UTC day) and enforces a soft safety cap of **285 emails/day** (`BREVO_DAILY_SOFT_CAP`). Above 285/day it refuses further sends and logs the reason so you never incur unexpected overage charges.
- `/admin/notifications` displays `X / 300` emails sent today.

## 2. ntfy.sh Free — Instant iPhone Push Alerts

1. Install the free **ntfy** app from the iOS App Store.
2. Pick a **private, unguessable topic name** (treat it like a password — e.g., `cv3dp-` plus 24 random letters/numbers). Anyone who knows a topic name on public `ntfy.sh` can subscribe to it, so keep it private and never share it.
3. In the ntfy iOS app, tap **+** and subscribe to your private topic (default server `https://ntfy.sh`).
4. Configure these Worker secrets:
   - `NTFY_SERVER_URL` — optional (defaults to `https://ntfy.sh`; change only if self-hosting)
   - `NTFY_TOPIC` — your private unguessable topic name
   - `NTFY_AUTH_TOKEN` — optional Bearer token if you use a paid/self-hosted protected topic

Push alert `Title` headers are automatically sanitized to printable ASCII so em-dashes or symbols never fail inside Cloudflare Workers' Fetch API.

## 3. Privacy & Deduplication Rules

- **Strict pickup-address guard:** `privatePickupAddress` is **never** included in `quote_requested`, `quote_ready`, `deposit_confirmed`, `filament_ordered`, `order_delayed`, or `order_completed` emails.
- Pickup emails (`ready_for_pickup`, `pickup_reminder`, `uncollected_reminder`) are blocked with HTTP `409 PICKUP_NOT_READY` unless the required deposit is satisfied **and** the order status is `ready_for_pickup`, `pickup_scheduled`, or `uncollected`.
- **Deduplication cooldown:** Automatic customer and admin notifications suppress duplicate sends within a cooldown window (`15 min` for most admin alerts, `60 min` for standard customer emails, `12 hours` for pickup/uncollected reminders and low-stock alerts) and record `skipped_deduped` in `notification_logs`.
- **Editable templates:** Customize customer email subjects and bodies (with `{{QUOTE_NUMBER}}`, `{{TOTAL}}`, `{{DEPOSIT}}`, `{{BALANCE}}`, `{{TRACKING_URL}}`, `{{PICKUP_ADDRESS}}`, `{{PICKUP_DEADLINE}}`, `{{FILAMENT_ETA}}`, `{{CUSTOM_NOTE}}`) under `/admin/settings`.

## 4. Testing Your Setup

1. Open `/admin/notifications`.
2. Choose **Both (Email + Push)**, **Email Only**, or **iPhone Push Only**.
3. Click **Send Test Notification** and check the status badge (`sent`, `skipped_unconfigured`, or `failed` with exact provider error) in the log list.
