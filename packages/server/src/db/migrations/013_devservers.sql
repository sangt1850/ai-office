-- P9: dev server run profiles (ARCHITECTURE 16)
CREATE TABLE IF NOT EXISTS run_profile (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  cwd TEXT NOT NULL,
  command TEXT NOT NULL,
  env TEXT NOT NULL DEFAULT '{}',
  port INTEGER,
  probe_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_run_profile_project ON run_profile(project_id);
