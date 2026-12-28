-- Migration 0007: Stage 6 Operating Expenses, Printer Maintenance & Hands-On Labour Logs
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN (
      'filament_purchase',
      'maintenance_parts',
      'equipment',
      'electricity_utility',
      'packaging_supplies',
      'payment_fees',
      'software_domain',
      'marketing',
      'licensing_insurance',
      'other'
    )
  ),
  vendor TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  tax_cents INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CAD',
  payment_method TEXT NOT NULL DEFAULT 'card' CHECK (
    payment_method IN ('card', 'interac_etransfer', 'cash', 'bank_transfer', 'other')
  ),
  printer_id INTEGER,
  quote_id INTEGER,
  spool_id INTEGER,
  receipt_reference TEXT NOT NULL DEFAULT '',
  is_deductible INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (printer_id) REFERENCES printers(id) ON DELETE SET NULL,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE SET NULL,
  FOREIGN KEY (spool_id) REFERENCES spools(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_category_date ON expenses(category, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_printer ON expenses(printer_id);

CREATE TABLE IF NOT EXISTS maintenance_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  printer_id INTEGER NOT NULL,
  performed_at TEXT NOT NULL,
  component_type TEXT NOT NULL CHECK (
    component_type IN (
      'nozzle',
      'hotend',
      'build_plate',
      'extruder',
      'ptfe_tubing',
      'lubrication',
      'ams_component',
      'belt_motion',
      'fan_cooling',
      'other'
    )
  ),
  title TEXT NOT NULL,
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  printer_hours_at_service REAL,
  expense_id INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (printer_id) REFERENCES printers(id) ON DELETE CASCADE,
  FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_maintenance_printer_date ON maintenance_logs(printer_id, performed_at DESC);

CREATE TABLE IF NOT EXISTS labour_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER,
  printer_id INTEGER,
  work_date TEXT NOT NULL,
  task_type TEXT NOT NULL CHECK (
    task_type IN (
      'file_review',
      'slicing',
      'customer_communication',
      'printer_prep',
      'support_removal',
      'finishing',
      'quality_inspection',
      'pickup_coordination',
      'other'
    )
  ),
  minutes REAL NOT NULL CHECK (minutes > 0),
  hourly_rate_cents INTEGER NOT NULL CHECK (hourly_rate_cents >= 0),
  cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0),
  is_personal INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE SET NULL,
  FOREIGN KEY (printer_id) REFERENCES printers(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES admin_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_labour_date ON labour_logs(work_date DESC);
CREATE INDEX IF NOT EXISTS idx_labour_quote_date ON labour_logs(quote_id, work_date DESC);
