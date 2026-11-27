-- P5: ratchet candidates (signal → proposal → applied / rejected)
CREATE TABLE IF NOT EXISTS ratchet_candidate (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  signal TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  prescription TEXT NOT NULL,
  action TEXT NOT NULL,
  target_key TEXT NOT NULL,
  rule TEXT,
  hook_id TEXT,
  custom_draft TEXT,
  evidence_json TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  reject_reason TEXT,
  change_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_ratchet_project ON ratchet_candidate (project_id, status);
