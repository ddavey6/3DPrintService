-- Migration 0006: Stage 5 Bambu Lab read-only telemetry sync, bridge tokens & print job reconciliation
PRAGMA foreign_keys = ON;

ALTER TABLE printers ADD COLUMN firmware_version TEXT NOT NULL DEFAULT '';
ALTER TABLE printers ADD COLUMN last_sync_at TEXT;
ALTER TABLE printers ADD COLUMN last_sync_status TEXT NOT NULL DEFAULT 'never';
ALTER TABLE printers ADD COLUMN last_sync_error TEXT NOT NULL DEFAULT '';
ALTER TABLE printers ADD COLUMN sync_verified_on_hardware INTEGER NOT NULL DEFAULT 0;
ALTER TABLE printers ADD COLUMN live_state_json TEXT;
ALTER TABLE printers ADD COLUMN failed_print_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE printers ADD COLUMN total_wasted_grams REAL NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS bridge_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_used_at TEXT,
  revoked_at TEXT,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_bridge_tokens_active ON bridge_tokens(is_active, created_at DESC);

CREATE TABLE IF NOT EXISTS printer_telemetry_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  printer_id INTEGER NOT NULL,
  event_hash TEXT NOT NULL,
  gcode_state TEXT NOT NULL,
  is_simulated INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL,
  reported_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (printer_id) REFERENCES printers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_printer_snapshots_printer_created
  ON printer_telemetry_snapshots(printer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS print_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  printer_id INTEGER NOT NULL,
  quote_id INTEGER,
  external_job_key TEXT NOT NULL UNIQUE,
  subtask_name TEXT NOT NULL DEFAULT '',
  job_type TEXT NOT NULL DEFAULT 'unclassified' CHECK (job_type IN ('unclassified', 'business', 'personal', 'failed')),
  gcode_state TEXT NOT NULL DEFAULT 'UNKNOWN',
  progress_percent REAL,
  estimated_grams REAL,
  actual_grams REAL,
  wasted_grams REAL,
  duration_minutes REAL,
  ams_mapping_json TEXT NOT NULL DEFAULT '[]',
  is_simulated INTEGER NOT NULL DEFAULT 0,
  filament_reconciled INTEGER NOT NULL DEFAULT 0,
  hours_recorded INTEGER NOT NULL DEFAULT 0,
  spool_id INTEGER,
  deduction_skipped_reason TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (printer_id) REFERENCES printers(id) ON DELETE CASCADE,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE SET NULL,
  FOREIGN KEY (spool_id) REFERENCES spools(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_print_jobs_printer_created ON print_jobs(printer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_print_jobs_reconciled ON print_jobs(filament_reconciled, created_at DESC);
