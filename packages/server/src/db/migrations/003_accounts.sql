CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'claude',
  auth_type TEXT NOT NULL DEFAULT 'api_key',
  api_key TEXT NOT NULL DEFAULT '',
  config_dir TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE project ADD COLUMN account_id TEXT;
