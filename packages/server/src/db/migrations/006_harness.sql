-- P2: harness change history and assistant conversations

CREATE TABLE IF NOT EXISTS harness_change (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT,
  config_dir TEXT,
  file_key TEXT NOT NULL,
  abs_path TEXT NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL,
  before_hash TEXT NOT NULL,
  after_hash TEXT NOT NULL,
  backup_dir TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_harness_change_project ON harness_change (project_id, id);

CREATE TABLE IF NOT EXISTS proposal_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_key TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  draft TEXT,
  draft_version INTEGER,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_proposal_message_thread ON proposal_message (thread_key, id);
