# Database Schema (Cloudflare D1 / SQLite)

Migrations live in `apps/api/migrations/`.

## Migration `0001_initial.sql` (Stage 1)

| Table | Purpose | Key Design Notes |
|---|---|---|
| `admin_users` | Owner/admin accounts | Stores `email` (unique), `display_name`, `password_hash` (`pbkdf2_sha256$<iter>$<saltB64>$<hashB64>`), `role`, `is_active`, timestamps. |
| `admin_sessions` | Server-side admin sessions | Stores only `token_hash` (SHA-256 of cookie token), `user_id` (FK cascade), `expires_at`, `created_at`, `user_agent`. |
| `admin_passkeys` | Reserved for WebAuthn Face ID Passkeys | Schema ready for Stage 2/3 Passkey enrollment (`credential_id`, `public_key`, `counter`, `transports`). |
| `business_settings` | Singleton (`id = 1`) configurable store settings | JSON blob covering business identity, contact info, **admin-only** `privatePickupAddress`, `interacEmail`, turnaround ranges, pickup deadline, and configurable customer policies. |
| `pricing_rule_versions` | Append-only versioned pricing snapshots | `version_number` (unique int), `rules_json`, `notes`, `created_by_user_id`, `created_at`. Never edited in place; new updates insert a new version row. |
| `printers` | Printer records | Pre-seeded with **Bambu Lab X2D** (`256×256×260` / `235.5×256×256` dual, AMS 2 Pro, enclosed, 65 °C chamber) and **Bambu Lab A1 Mini** (`180×180×180`, open). |
| `quotes` | Public quote requests & snapshots | `quote_number` (unique, e.g. `CV-2026-0001`), `public_token_hash` (SHA-256 of 256-bit unguessable customer link token), `status` (22-state enum), `pricing_version_id` (**`ON DELETE RESTRICT`**), `pricing_snapshot_json`, `estimate_json`, external model URL + repo tag, materials JSON, contact info, IP/policy consent timestamps, `ip_hash`, private `admin_notes`. |
| `quote_events` | Status/note history ledger | Tracks `quote_id`, `from_status`, `to_status`, `actor_type`, `actor_id`, `note`, `created_at`. |
| `audit_logs` | Security & admin action log | Records logins (success/fail), logouts, pricing version creations, settings updates, and quote updates. |
| `rate_limit_buckets` | D1-backed fixed-window rate limiter | Keyed by `(bucket_key, window_start)` to protect login and public quote endpoints without external Redis/KV costs. |

## Planned Future Tables (Stages 2–6)

- **Stage 2:** `filament_products`, `spools`, `spool_adjustments`, `spool_reservations`
- **Stage 3:** `quote_files` (Google Drive file IDs, SHA-256, expiry), `slicer_imports`
- **Stage 4:** `orders`, `order_events`, `payments`, `notification_logs`
- **Stage 5:** `printer_telemetry_snapshots`, `print_jobs`
- **Stage 6:** `expenses`, `labour_logs`, `maintenance_logs`

## Privacy & Integrity Guarantees

- Customer tracking tokens are stored **only as SHA-256 hashes** — a database dump cannot expose live private tracking URLs.
- `quotes.pricing_version_id` uses `ON DELETE RESTRICT` and stores `pricing_snapshot_json` so historic quotes are never retroactively altered by pricing changes.
- `business_settings.privatePickupAddress` and `interacEmail` are stripped from `GET /api/public/config`.
