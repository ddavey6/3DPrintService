-- Migration 0008: Native Web Push (VAPID / RFC 8291) admin device subscriptions
-- Note: admin_push_subscriptions contains private browser push keys (p256dh, auth)
-- and is intentionally excluded from secret-free logical backup exports.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_label TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_success_at TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (admin_user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_admin_push_subs_active
  ON admin_push_subscriptions(is_active, admin_user_id, updated_at DESC);
