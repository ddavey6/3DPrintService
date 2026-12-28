-- Migration 0001: Stage 1 Foundation schema for Comox Valley 3D Printing
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_user_id ON admin_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions(expires_at);

-- Reserved for WebAuthn Passkey / Face ID enrollment in a later stage.
CREATE TABLE IF NOT EXISTS admin_passkeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  nickname TEXT NOT NULL DEFAULT 'Device Passkey',
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_admin_passkeys_user_id ON admin_passkeys(user_id);

CREATE TABLE IF NOT EXISTS business_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  settings_json TEXT NOT NULL,
  updated_by_user_id INTEGER,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (updated_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS pricing_rule_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_number INTEGER NOT NULL UNIQUE,
  rules_json TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_pricing_versions_number ON pricing_rule_versions(version_number DESC);

CREATE TABLE IF NOT EXISTS printers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  build_volume_single_x REAL NOT NULL,
  build_volume_single_y REAL NOT NULL,
  build_volume_single_z REAL NOT NULL,
  build_volume_dual_x REAL,
  build_volume_dual_y REAL,
  build_volume_dual_z REAL,
  is_enclosed INTEGER NOT NULL DEFAULT 0,
  max_nozzle_temp_c INTEGER NOT NULL DEFAULT 300,
  max_chamber_temp_c INTEGER NOT NULL DEFAULT 0,
  ams_model TEXT,
  supported_materials_json TEXT NOT NULL,
  watts_estimate INTEGER NOT NULL DEFAULT 150,
  purchase_cost_cents INTEGER NOT NULL DEFAULT 0,
  useful_hours INTEGER NOT NULL DEFAULT 2500,
  residual_value_cents INTEGER NOT NULL DEFAULT 0,
  operating_hours REAL NOT NULL DEFAULT 0,
  availability_status TEXT NOT NULL DEFAULT 'idle',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_number TEXT NOT NULL UNIQUE,
  public_token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'quote_requested',
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  external_model_url TEXT,
  model_repository TEXT,
  model_description TEXT NOT NULL DEFAULT '',
  materials_json TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  dimensions_scale TEXT NOT NULL DEFAULT '',
  intended_use TEXT NOT NULL DEFAULT '',
  quality_requirement TEXT NOT NULL DEFAULT 'standard',
  notes TEXT NOT NULL DEFAULT '',
  is_rush INTEGER NOT NULL DEFAULT 0,
  known_grams REAL,
  known_print_minutes INTEGER,
  pricing_version_id INTEGER NOT NULL,
  pricing_snapshot_json TEXT NOT NULL,
  estimate_json TEXT,
  estimated_total_cents INTEGER,
  estimated_deposit_cents INTEGER,
  ip_rights_confirmed INTEGER NOT NULL DEFAULT 0,
  policy_accepted INTEGER NOT NULL DEFAULT 0,
  consent_recorded_at TEXT NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  admin_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (pricing_version_id) REFERENCES pricing_rule_versions(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status);
CREATE INDEX IF NOT EXISTS idx_quotes_created_at ON quotes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_customer_email ON quotes(customer_email);

CREATE TABLE IF NOT EXISTS quote_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_quote_events_quote_id ON quote_events(quote_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT NOT NULL,
  actor_id INTEGER,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (bucket_key, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_expires ON rate_limit_buckets(expires_at);
