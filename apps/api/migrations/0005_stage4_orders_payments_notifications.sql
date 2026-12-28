-- Migration 0005: Stage 4 Orders lifecycle timestamps, payment ledger, BC acceptance snapshot & notifications
PRAGMA foreign_keys = ON;

ALTER TABLE quotes ADD COLUMN deposit_confirmed_at TEXT;
ALTER TABLE quotes ADD COLUMN production_started_at TEXT;
ALTER TABLE quotes ADD COLUMN ready_for_pickup_at TEXT;
ALTER TABLE quotes ADD COLUMN pickup_deadline_at TEXT;
ALTER TABLE quotes ADD COLUMN pickup_scheduled_at TEXT;
ALTER TABLE quotes ADD COLUMN pickup_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE quotes ADD COLUMN completed_at TEXT;
ALTER TABLE quotes ADD COLUMN cancelled_at TEXT;
ALTER TABLE quotes ADD COLUMN cancellation_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE quotes ADD COLUMN filament_supplier_eta TEXT;
ALTER TABLE quotes ADD COLUMN queue_position INTEGER;
ALTER TABLE quotes ADD COLUMN bc_supply_date TEXT;
ALTER TABLE quotes ADD COLUMN acceptance_snapshot_json TEXT;

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('deposit', 'partial_payment', 'final_balance', 'refund')),
  method TEXT NOT NULL DEFAULT 'interac_etransfer' CHECK (method IN ('interac_etransfer', 'cash_pickup', 'other')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'CAD',
  reference_code TEXT NOT NULL DEFAULT '',
  payer_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL,
  recorded_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE,
  FOREIGN KEY (recorded_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_quote_id ON payments(quote_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_received_at ON payments(received_at DESC);

CREATE TABLE IF NOT EXISTS notification_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER,
  channel TEXT NOT NULL CHECK (channel IN ('email_brevo', 'push_ntfy')),
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('customer', 'admin')),
  recipient_target TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  dedupe_key TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  body_preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('sent', 'skipped_unconfigured', 'skipped_disabled', 'skipped_deduped', 'failed')),
  provider_message_id TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_notification_logs_quote_id ON notification_logs(quote_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_logs_dedupe ON notification_logs(dedupe_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_logs_channel_status ON notification_logs(channel, status, created_at DESC);
