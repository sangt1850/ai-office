-- Add role agents: unit with kind='role' and a role column for the agent type
-- e.g. role='planner', 'tester', 'reviewer'

-- SQLite doesn't support ALTER CHECK, so we recreate the constraint by adding the column
-- and relying on application-level validation. The CHECK on kind is in 001 but SQLite
-- doesn't enforce CHECK on ALTER ADD COLUMN, so we just add the role column.
ALTER TABLE unit ADD COLUMN role TEXT;

-- For existing rows, role stays NULL (they are code units, not role agents).
