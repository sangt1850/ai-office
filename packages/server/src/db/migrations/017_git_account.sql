-- P14: Git accounts (who commits and which login a repository uses). Tokens are never stored here:
-- they go to the OS credential helper through `git credential approve`.
CREATE TABLE IF NOT EXISTS git_account (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  host TEXT NOT NULL DEFAULT '',        -- e.g. github.com, gitlab.company.com (https login)
  username TEXT NOT NULL DEFAULT '',    -- login on that host
  name TEXT NOT NULL,                   -- commit author name
  email TEXT NOT NULL,                  -- commit author email
  ssh_key TEXT NOT NULL DEFAULT '',     -- path of a private key (ssh remotes), optional
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
