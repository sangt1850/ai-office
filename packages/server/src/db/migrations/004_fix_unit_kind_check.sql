-- Remove the CHECK constraint on unit.kind to allow 'role' kind
-- SQLite requires table recreation to modify CHECK constraints

CREATE TABLE unit_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  stack TEXT,
  role TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO unit_new (id, project_id, name, path, kind, stack, role, status, created_at)
  SELECT id, project_id, name, path, kind, stack, role, status, created_at FROM unit;

DROP TABLE unit;

ALTER TABLE unit_new RENAME TO unit;
