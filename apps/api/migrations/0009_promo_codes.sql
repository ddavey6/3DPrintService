-- Stage 7+: Promo / Discount Codes & Friends-and-Family Near-Cost Pricing
-- Additive migration (safe for live staging/prod D1 databases)

CREATE TABLE IF NOT EXISTS promo_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed_cents', 'friends_cost')),
  discount_percent REAL NOT NULL DEFAULT 0,
  discount_fixed_cents INTEGER NOT NULL DEFAULT 0,
  friends_material_percent REAL NOT NULL DEFAULT 25,
  friends_machine_hour_cents INTEGER NOT NULL DEFAULT 0,
  friends_waive_minimum INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  max_uses INTEGER,
  times_used INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_by_user_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_promo_codes_code ON promo_codes(code);
CREATE INDEX IF NOT EXISTS idx_promo_codes_active ON promo_codes(is_active);

ALTER TABLE quotes ADD COLUMN promo_code TEXT NOT NULL DEFAULT '';
ALTER TABLE quotes ADD COLUMN promo_snapshot_json TEXT;
