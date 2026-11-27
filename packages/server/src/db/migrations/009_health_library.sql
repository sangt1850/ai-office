-- P6: ignored health findings
CREATE TABLE IF NOT EXISTS health_ignore (
  fingerprint TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
