-- Migration 0002: Stage 2 Filament Catalogue, Physical Spools, Adjustments & Atomic Reservations
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS filament_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_source TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT UNIQUE,
  manufacturer TEXT NOT NULL,
  material_code TEXT NOT NULL,
  material_type TEXT NOT NULL,
  product_name TEXT NOT NULL,
  colour_name TEXT NOT NULL,
  colour_code TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL DEFAULT '',
  swatch_hex TEXT NOT NULL DEFAULT '',
  swatch_hexes_json TEXT NOT NULL DEFAULT '[]',
  image_url TEXT NOT NULL DEFAULT '',
  nominal_weight_g REAL NOT NULL DEFAULT 1000 CHECK (nominal_weight_g > 0),
  empty_spool_weight_g REAL NOT NULL DEFAULT 250 CHECK (empty_spool_weight_g >= 0),
  retail_price_cad_cents INTEGER CHECK (retail_price_cad_cents IS NULL OR retail_price_cad_cents >= 0),
  format TEXT NOT NULL DEFAULT 'spool' CHECK (format IN ('spool', 'refill')),
  supplier_url TEXT NOT NULL DEFAULT '',
  characteristics TEXT NOT NULL DEFAULT '',
  printer_compatibility_json TEXT NOT NULL DEFAULT '["X2D","A1_MINI"]',
  ams_compatible INTEGER NOT NULL DEFAULT 1,
  special_orderable INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_filament_products_material_active
  ON filament_products(material_code, is_active);
CREATE INDEX IF NOT EXISTS idx_filament_products_mfr_colour
  ON filament_products(manufacturer, colour_name);

CREATE TABLE IF NOT EXISTS spools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  spool_code TEXT NOT NULL UNIQUE,
  product_id INTEGER NOT NULL,
  rfid_uid TEXT UNIQUE,
  original_weight_g REAL NOT NULL CHECK (original_weight_g > 0),
  remaining_g REAL NOT NULL CHECK (remaining_g >= 0),
  reserved_g REAL NOT NULL DEFAULT 0 CHECK (reserved_g >= 0),
  empty_spool_weight_g REAL NOT NULL DEFAULT 250 CHECK (empty_spool_weight_g >= 0),
  purchase_date TEXT,
  purchase_cost_cad_cents INTEGER CHECK (purchase_cost_cad_cents IS NULL OR purchase_cost_cad_cents >= 0),
  retail_replacement_cad_cents INTEGER CHECK (retail_replacement_cad_cents IS NULL OR retail_replacement_cad_cents >= 0),
  location TEXT NOT NULL DEFAULT 'storage_shelf' CHECK (
    location IN (
      'x2d_ams',
      'a1_mini_ams',
      'external_spool_holder',
      'storage_shelf',
      'filament_dryer',
      'unopened_stock',
      'empty_discarded'
    )
  ),
  printer_id INTEGER,
  ams_slot INTEGER CHECK (ams_slot IS NULL OR (ams_slot >= 1 AND ams_slot <= 16)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'empty', 'archived')),
  last_measured_at TEXT NOT NULL,
  measurement_source TEXT NOT NULL DEFAULT 'initial_entry',
  measurement_reliability INTEGER NOT NULL DEFAULT 3 CHECK (measurement_reliability >= 1 AND measurement_reliability <= 5),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES filament_products(id) ON DELETE RESTRICT,
  FOREIGN KEY (printer_id) REFERENCES printers(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_spools_product_status ON spools(product_id, status);
CREATE INDEX IF NOT EXISTS idx_spools_location_status ON spools(location, status);
CREATE INDEX IF NOT EXISTS idx_spools_printer_id ON spools(printer_id);

CREATE TABLE IF NOT EXISTS spool_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  spool_id INTEGER NOT NULL,
  previous_g REAL NOT NULL,
  new_g REAL NOT NULL,
  delta_g REAL NOT NULL,
  method TEXT NOT NULL CHECK (
    method IN (
      'percent_estimate',
      'gram_estimate',
      'physical_weighing',
      'business_print',
      'personal_print',
      'failed_print',
      'bulk_import',
      'ams_sync',
      'manual_correction',
      'initial_entry'
    )
  ),
  reason TEXT NOT NULL DEFAULT '',
  is_personal_print INTEGER NOT NULL DEFAULT 0,
  gross_weight_g REAL,
  tare_weight_g REAL,
  quote_id INTEGER,
  actor_type TEXT NOT NULL DEFAULT 'admin',
  actor_id INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (spool_id) REFERENCES spools(id) ON DELETE CASCADE,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_spool_adjustments_spool_created
  ON spool_adjustments(spool_id, created_at DESC);

CREATE TABLE IF NOT EXISTS spool_reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER,
  order_reference TEXT NOT NULL DEFAULT '',
  spool_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  estimated_grams REAL NOT NULL CHECK (estimated_grams > 0),
  reserve_percent REAL NOT NULL DEFAULT 15 CHECK (reserve_percent >= 0),
  reserved_grams REAL NOT NULL CHECK (reserved_grams > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'released', 'cancelled')),
  risk_level TEXT NOT NULL DEFAULT 'standard' CHECK (risk_level IN ('standard', 'high_risk', 'custom')),
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE,
  FOREIGN KEY (spool_id) REFERENCES spools(id) ON DELETE RESTRICT,
  FOREIGN KEY (product_id) REFERENCES filament_products(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_spool_reservations_spool_status
  ON spool_reservations(spool_id, status);
CREATE INDEX IF NOT EXISTS idx_spool_reservations_quote_status
  ON spool_reservations(quote_id, status);
CREATE INDEX IF NOT EXISTS idx_spool_reservations_product_status
  ON spool_reservations(product_id, status);

-- Atomic reservation integrity trigger: prevents double-booking across concurrent or batched requests.
CREATE TRIGGER IF NOT EXISTS trg_spool_reservation_check_insert
BEFORE INSERT ON spool_reservations
WHEN NEW.status = 'active'
BEGIN
  SELECT CASE
    WHEN (SELECT COUNT(*) FROM spools WHERE id = NEW.spool_id AND status = 'active') = 0
      THEN RAISE(ABORT, 'SPOOL_NOT_ACTIVE')
    WHEN (
      SELECT ROUND(remaining_g - reserved_g, 2)
      FROM spools
      WHERE id = NEW.spool_id
    ) < ROUND(NEW.reserved_grams, 2)
      THEN RAISE(ABORT, 'INSUFFICIENT_AVAILABLE_FILAMENT')
  END;

  UPDATE spools
  SET reserved_g = ROUND(reserved_g + NEW.reserved_grams, 2),
      updated_at = NEW.created_at
  WHERE id = NEW.spool_id;
END;

-- Atomic release trigger: decrements reserved_g whenever an active reservation transitions to consumed/released/cancelled.
CREATE TRIGGER IF NOT EXISTS trg_spool_reservation_release
AFTER UPDATE OF status ON spool_reservations
WHEN OLD.status = 'active' AND NEW.status != 'active'
BEGIN
  UPDATE spools
  SET reserved_g = MAX(0, ROUND(reserved_g - OLD.reserved_grams, 2)),
      updated_at = COALESCE(NEW.resolved_at, CURRENT_TIMESTAMP)
  WHERE id = OLD.spool_id;
END;
