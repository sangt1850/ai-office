-- "아니/아냐" no longer count as a correction word: they open too many ordinary prompts. Drop the untouched
-- open proposals they created (no rule written yet, no custom draft). Rejected/applied rows and proposals the
-- user already worked on stay.
DELETE FROM ratchet_candidate
WHERE signal = 'correction'
  AND status = 'open'
  AND custom_draft IS NULL
  AND rule IS NULL
  AND (evidence_json LIKE '%"text":"사용자: 아니%' OR evidence_json LIKE '%"text":"사용자: 아냐%');
