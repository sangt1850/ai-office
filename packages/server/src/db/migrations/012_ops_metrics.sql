-- P8: host metrics history and disk usage scans (ARCHITECTURE 15)
CREATE TABLE IF NOT EXISTS metric_minute (
  ts TEXT PRIMARY KEY,          -- minute, ISO 'YYYY-MM-DDTHH:MM'
  cpu REAL NOT NULL,
  mem REAL NOT NULL,
  swap REAL,
  load1 REAL,
  temp REAL
);

CREATE TABLE IF NOT EXISTS disk_scan (
  target TEXT PRIMARY KEY,      -- absolute folder path
  label TEXT NOT NULL,
  kind TEXT NOT NULL,           -- project | claude | app
  project_id TEXT,
  bytes INTEGER NOT NULL DEFAULT 0,
  files INTEGER NOT NULL DEFAULT 0,
  breakdown TEXT NOT NULL DEFAULT '[]',
  truncated INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  scanned_at TEXT NOT NULL DEFAULT (datetime('now'))
);
