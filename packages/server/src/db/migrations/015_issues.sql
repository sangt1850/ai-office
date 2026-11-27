-- P11: error issues from project logs (ARCHITECTURE 17)
CREATE TABLE IF NOT EXISTS log_source (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('error', 'app', 'jdbc')),
  enabled INTEGER NOT NULL DEFAULT 1,
  offset INTEGER NOT NULL DEFAULT 0,
  inode TEXT,
  last_read_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, path)
);

CREATE TABLE IF NOT EXISTS issue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('app', 'sql', 'startup', 'other')),
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  culprit TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'ignored')),
  count INTEGER NOT NULL DEFAULT 0,
  first_seen INTEGER NOT NULL,     -- epoch ms
  last_seen INTEGER NOT NULL,
  regressed INTEGER NOT NULL DEFAULT 0,
  resolved_at INTEGER,
  last_source TEXT,
  UNIQUE (project_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_issue_project ON issue(project_id, status, last_seen);

CREATE TABLE IF NOT EXISTS issue_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  source TEXT,
  text TEXT NOT NULL,              -- masked
  sql TEXT                         -- masked
);
CREATE INDEX IF NOT EXISTS idx_issue_event_issue ON issue_event(issue_id, id);
