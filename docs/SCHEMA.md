# Database Schema (Cloudflare D1 / SQLite)

Migrations live in `apps/api/migrations/` and run in sorted order.

## Migration `0001_initial.sql` (Stage 1)

| Table | Purpose | Key Design Notes |
|---|---|---|
| `admin_users` | Owner/admin accounts | Stores `email` (unique), `display_name`, `password_hash` (`pbkdf2_sha256$<iter>$<saltB64>$<hashB64>`), `role`, `is_active`, timestamps. |
| `admin_sessions` | Server-side admin sessions | Stores only `token_hash` (SHA-256 of cookie token), `user_id` (FK cascade), `expires_at`, `created_at`, `user_agent`. |
| `admin_passkeys` | Reserved for WebAuthn Face ID Passkeys | Schema ready for future Passkey enrollment. |
| `business_settings` | Singleton (`id = 1`) configurable store settings | JSON blob covering business identity, contact info, **admin-only** `privatePickupAddress` & `interacEmail`, pickup deadline, and configurable customer policies. |
| `pricing_rule_versions` | Append-only versioned pricing snapshots | `version_number` (unique int), `rules_json`, `notes`, `created_by_user_id`, `created_at`. Never edited in place. |
| `printers` | Printer records | Pre-seeded with **Bambu Lab X2D** (`256×256×260` / `235.5×256×256` dual, AMS 2 Pro, enclosed, 65 °C chamber) and **Bambu Lab A1 Mini** (`180×180×180`, open). |
| `quotes` | Public quote requests & snapshots | `quote_number`, `public_token_hash` (SHA-256), `status` (22-state enum), `pricing_version_id` (`ON DELETE RESTRICT`), `pricing_snapshot_json`, `estimate_json`, external URL + repo tag, materials JSON (including optional `productId`), consent timestamps, `ip_hash`, private `admin_notes`. |
| `quote_events` | Status/note history ledger | Tracks status transitions and actors. |
| `audit_logs` | Security & admin action log | Records logins, pricing versions, settings updates, quote updates, catalogue edits, spool changes, bulk imports, and reservations. |
| `rate_limit_buckets` | D1-backed fixed-window rate limiter | Keyed by `(bucket_key, window_start)`. |

## Migration `0002_inventory.sql` (Stage 2)

| Table | Purpose | Key Design Notes |
|---|---|---|
| `filament_products` | Catalogue products (distinct from owned spools) | Stores manufacturer, `material_code` (maps to pricing rules), `material_type`, `product_name`, `colour_name`, `colour_code`, `sku`, `swatch_hex` + `swatch_hexes_json`, nominal & tare weights, nullable `retail_price_cad_cents`, `format` (`spool`/`refill`), `supplier_url`, `printer_compatibility_json`, `ams_compatible`, `special_orderable`, `is_active`. |
| `spools` | Individual physical spools | `spool_code` (unique, e.g. `SP-0001`), `product_id` (`ON DELETE RESTRICT`), optional unique `rfid_uid`, `original_weight_g`, `remaining_g`, `reserved_g`, `empty_spool_weight_g`, purchase date/cost, retail replacement cost, `location` (7 standard locations), `printer_id`, `ams_slot`, `status`, `last_measured_at`, `measurement_source`, `measurement_reliability` (`1` AMS → `5` scale). |
| `spool_adjustments` | Append-only weight/consumption ledger | Tracks `previous_g`, `new_g`, `delta_g`, `method`, `reason`, `is_personal_print`, optional `gross_weight_g` / `tare_weight_g`, `quote_id`, actor, timestamp. |
| `spool_reservations` | Atomic filament holds | `quote_id`, `order_reference`, `spool_id` (`ON DELETE RESTRICT`), `product_id`, `estimated_grams`, `reserve_percent`, `reserved_grams`, `status` (`active`, `consumed`, `released`, `cancelled`), `risk_level`, timestamps. |

### Atomic Reservation Triggers (`0002_inventory.sql`)

- `trg_spool_reservation_check_insert` (`BEFORE INSERT ON spool_reservations WHEN NEW.status = 'active'`): aborts with `SPOOL_NOT_ACTIVE` or `INSUFFICIENT_AVAILABLE_FILAMENT` if `ROUND(remaining_g - reserved_g, 2) < ROUND(NEW.reserved_grams, 2)`, atomically rolling back the entire D1 `batch()`, and otherwise increments `spools.reserved_g`.
- `trg_spool_reservation_release` (`AFTER UPDATE OF status ON spool_reservations WHEN OLD.status = 'active' AND NEW.status != 'active'`): atomically decrements `spools.reserved_g`.

## Migration `0003_seed_bambu_catalogue.sql` (Stage 2)

- Generated via `scripts/generate-bambu-seed.mjs` from MIT-licensed `Donkie/SpoolmanDB` (`328` genuine Bambu Lab products).
- `retail_price_cad_cents` is `NULL` and `sku` / `colour_code` / `supplier_url` are empty strings — **zero fabricated pricing or SKUs**.

## Migration `0004_stage3_files_and_workbench.sql` (Stage 3)

- Extends `quotes` with `public_token_enc` (AES-256-GCM encrypted tracking token so owners can copy a customer's quote link without storing plaintext tokens), `reviewed_input_json`, `approved_quote_json`, `approved_total_cents`, `approved_deposit_cents`, `approved_at`, `quote_expires_at`, `accepted_at`, and `assigned_printer_id`.

| Table | Purpose | Key Design Notes |
|---|---|---|
| `quote_files` | Private uploaded model files | Stores `original_filename`, `sanitized_filename`, `file_ext`, `file_kind` (`stl_binary`, `stl_ascii`, `3mf_sliced`, `3mf_unsliced`, `obj`, `step`), `size_bytes`, `sha256_hex`, `storage_provider` (`google_drive` or `local_d1`), `storage_key` (never returned publicly), `dimensions_json`, `metadata_json`, `expires_at` (30 days), `deleted_at`. |
| `quote_file_chunks` | Local-dev storage fallback | Stores `384 KB` base64-encoded chunks strictly when `ENVIRONMENT === 'local'` and Google Drive secrets are absent. Staging/production never write binary uploads to D1. |
| `slicer_imports` | Slicer / OCR import audit ledger | Tracks `source_type` (`sliced_3mf`, `unsliced_3mf`, `gcode`, `screenshot_ocr`, `manual`), `filename`, OCR `confidence`, `extracted_summary_json`, and `warnings_json`. |

## Migration `0005_stage4_orders_payments_notifications.sql` (Stage 4)

- Extends `quotes` with **13 lifecycle & BC compliance columns**: `deposit_confirmed_at`, `production_started_at`, `ready_for_pickup_at`, `pickup_scheduled_at`, `pickup_deadline_at`, `pickup_notes`, `completed_at`, `cancelled_at`, `cancellation_reason`, `filament_supplier_eta`, `bc_supply_date`, `acceptance_snapshot_json`, and `last_pickup_reminder_at`.
  - Note: SQLite does not support `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so `0005` uses standard `ALTER TABLE quotes ADD COLUMN ...` statements.

| Table | Purpose | Key Design Notes |
|---|---|---|
| `payments` | Interac e-Transfer, cash & refund ledger | Append-only ledger keyed to `quote_id` (`ON DELETE RESTRICT`). Columns: `entry_type` (`deposit`, `partial_payment`, `final_balance`, `refund`), `method` (`interac_etransfer`, `cash_pickup`, `other`), `amount_cents` (positive integer), `currency` (`CAD`), `reference_code`, `payer_name`, `notes`, `received_at`, `recorded_by_user_id`, `created_at`. Indexed on `(quote_id, received_at DESC)` and `(received_at DESC)`. |
| `notification_logs` | Delivery audit, dedupe & daily cap tracking | Tracks `quote_id` (nullable), `channel` (`email_brevo`, `push_ntfy`), `recipient_role` (`customer`, `admin`), `recipient_target`, `event_type`, `dedupe_key`, `subject`, `body_preview`, `status` (`sent`, `skipped_unconfigured`, `skipped_disabled`, `skipped_deduped`, `failed`), `provider_message_id`, `error_message`, `created_at`. Indexed for dedupe cooldown lookup and UTC daily Brevo counter (`285/day` soft cap). |

## Migration `0006_stage5_bambu_sync.sql` (Stage 5)

- Extends `printers` with **8 telemetry & reliability columns**: `firmware_version`, `last_sync_at`, `last_sync_status` (`'never'`, `'ok'`, `'error'`), `last_sync_error`, `sync_verified_on_hardware` (only set `1` by non-simulated `/api/sync/bambu/push`), `live_state_json`, `failed_print_count`, and `total_wasted_grams`.

| Table | Purpose | Key Design Notes |
|---|---|---|
| `bridge_tokens` | Hashed outbound bridge credentials | Stores `label`, `token_prefix`, unique SHA-256 `token_hash` (never plaintext), `is_active`, `last_used_at`, `revoked_at`, `created_by_user_id`, `created_at`. |
| `printer_telemetry_snapshots` | Dedupe & telemetry history ring | Stores `printer_id` (FK cascade), `event_hash` (60s duplicate suppression for live MQTT packets), `gcode_state`, `is_simulated`, `summary_json`, `reported_at`, `created_at`. Pruned to latest 50 rows per printer. |
| `print_jobs` | Print job lifecycle & reconciliation ledger | Unique `external_job_key`, `printer_id`, nullable `quote_id`, `subtask_name`, `job_type` (`unclassified`, `business`, `personal`, `failed`), `gcode_state`, progress, estimated/actual/wasted grams, duration minutes, `ams_mapping_json`, `is_simulated`, `filament_reconciled`, `hours_recorded` (idempotent operating-hour guard), `spool_id`, `deduction_skipped_reason`, notes, timestamps. |

## Migration `0007_stage6_finance_reports.sql` (Stage 6)

| Table | Purpose | Key Design Notes |
|---|---|---|
| `expenses` | Business expense ledger | Tracks `expense_date`, `category` (10 categories), `vendor`, `description`, `amount_cents`, `tax_cents`, `currency` (`CAD`), `payment_method`, optional links to `printer_id` / `quote_id` / `spool_id`, `receipt_reference`, `is_deductible`, `notes`, timestamps. Indexed by date, category+date, and printer. |
| `maintenance_logs` | Printer service & repair logs | Linked to `printers` (`ON DELETE CASCADE`) and optionally to one auto-created `expenses` row (`expense_id`, `ON DELETE SET NULL`) to prevent duplicate expense entry. Tracks `performed_at`, `component_type` (nozzle, hotend, build plate, extruder, PTFE, lubrication, AMS, belt/motion, fan), `title`, `cost_cents`, `printer_hours_at_service`, `notes`. |
| `labour_logs` | Hands-on owner time ledger | Tracks optional `quote_id` / `printer_id`, `work_date`, `task_type` (file review, slicing, customer comms, prep, support removal, finishing, QC, pickup), `minutes`, `hourly_rate_cents`, `cost_cents` (`0` when `is_personal = 1`), `is_personal`, `notes`. |
