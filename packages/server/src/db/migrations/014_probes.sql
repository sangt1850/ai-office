-- P10: HTTP health checks (ARCHITECTURE 18)
CREATE TABLE IF NOT EXISTS probe (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  expect_status INTEGER,          -- NULL = any 2xx/3xx
  keyword TEXT,                   -- body must contain this (optional)
  interval_sec INTEGER NOT NULL DEFAULT 30,
  timeout_ms INTEGER NOT NULL DEFAULT 5000,
  slow_ms INTEGER NOT NULL DEFAULT 1500,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS probe_result (
  probe_id TEXT NOT NULL,
  ts TEXT NOT NULL,               -- minute 'YYYY-MM-DDTHH:MM'
  ok INTEGER NOT NULL DEFAULT 0,
  fail INTEGER NOT NULL DEFAULT 0,
  total_ms INTEGER NOT NULL DEFAULT 0,
  max_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (probe_id, ts)
);
