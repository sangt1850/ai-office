-- P1: hook events, project harness options, drop orchestrator-era tables

CREATE TABLE IF NOT EXISTS hook_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT,
  terminal_id TEXT NOT NULL,
  session_id TEXT,
  event TEXT NOT NULL,
  detail TEXT,
  payload_json TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hook_event_project ON hook_event (project_id, at);
CREATE INDEX IF NOT EXISTS idx_hook_event_session ON hook_event (session_id);

ALTER TABLE project ADD COLUMN harness_mode TEXT NOT NULL DEFAULT 'personal';
ALTER TABLE project ADD COLUMN status_hook INTEGER NOT NULL DEFAULT 0;

DROP TABLE IF EXISTS task_event;
DROP TABLE IF EXISTS permission_req;
DROP TABLE IF EXISTS permission_rule;
DROP TABLE IF EXISTS task;
DROP TABLE IF EXISTS session;
DROP TABLE IF EXISTS message;
DROP TABLE IF EXISTS thread;
DROP TABLE IF EXISTS shared_history;
DROP TABLE IF EXISTS usage;
DROP TABLE IF EXISTS rate_limit;
