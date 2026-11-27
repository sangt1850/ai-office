-- P3: role agents now live in .claude/agents templates; drop the old role rows
DELETE FROM unit WHERE kind = 'role';
