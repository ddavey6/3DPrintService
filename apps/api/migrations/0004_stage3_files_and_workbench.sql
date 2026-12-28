-- Migration 0004: Stage 3 private file storage, quote workbench, and customer approval
PRAGMA foreign_keys = ON;

ALTER TABLE quotes ADD COLUMN public_token_enc TEXT;
ALTER TABLE quotes ADD COLUMN reviewed_input_json TEXT;
ALTER TABLE quotes ADD COLUMN approved_quote_json TEXT;
ALTER TABLE quotes ADD COLUMN approved_total_cents INTEGER;
ALTER TABLE quotes ADD COLUMN approved_deposit_cents INTEGER;
ALTER TABLE quotes ADD COLUMN approved_at TEXT;
ALTER TABLE quotes ADD COLUMN quote_expires_at TEXT;
ALTER TABLE quotes ADD COLUMN accepted_at TEXT;
ALTER TABLE quotes ADD COLUMN assigned_printer_id INTEGER REFERENCES printers(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS quote_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER NOT NULL,
  original_filename TEXT NOT NULL,
  sanitized_filename TEXT NOT NULL,
  file_ext TEXT NOT NULL,
  file_kind TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256_hex TEXT NOT NULL,
  storage_provider TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  dimensions_json TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_quote_files_quote_id ON quote_files(quote_id);
CREATE INDEX IF NOT EXISTS idx_quote_files_expires_at ON quote_files(expires_at);

-- Local development/testing fallback storage only (staging/prod require Google Drive secrets).
CREATE TABLE IF NOT EXISTS quote_file_chunks (
  file_id INTEGER NOT NULL,
  chunk_index INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  PRIMARY KEY (file_id, chunk_index),
  FOREIGN KEY (file_id) REFERENCES quote_files(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS slicer_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER NOT NULL,
  source_type TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  confidence REAL,
  extracted_summary_json TEXT NOT NULL DEFAULT '{}',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_slicer_imports_quote_id ON slicer_imports(quote_id, created_at DESC);
