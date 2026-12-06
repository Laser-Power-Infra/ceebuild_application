-- Puja 06-12-2026: mill TC OCR runs in the background, not on an Admin press.
--   tc-read: hourly – TC records for mill TCs attached on receipts, then every TC file not read yet is read once
--   (one cached AI call per file hash), 40 per run; values wait for Admin confirmation on Mill TCs.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('tc-read', 'Mill TC reading (hourly :20)', 'SCHEDULED', '20 * * * *', TRUE,
   'Reads every uploaded mill TC not read yet (heat no., grade, C, Mn, S, P, Si, CE, yield, UTS, elongation per heat), incl. TCs attached on a receipt and old uploads; one cached AI call per file, 40 files per run; a file that failed 3 times is skipped. Values wait for Admin confirmation on Mill TCs.',
   'App only', 234)
ON CONFLICT (job_key) DO NOTHING;
