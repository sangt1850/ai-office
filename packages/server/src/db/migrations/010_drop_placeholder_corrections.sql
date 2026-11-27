-- Correction proposals used to carry a placeholder rule ("(정정 …을 규칙으로 정리해 주세요)") and were
-- created for every prompt starting with a correction word. Drop the untouched open ones; the next scan
-- re-proposes only corrections Claude acted on, with no placeholder line. Rejected/applied rows stay.
DELETE FROM ratchet_candidate
WHERE signal = 'correction'
  AND status = 'open'
  AND custom_draft IS NULL
  AND rule LIKE '(정정 %';
