-- Approved sheets inside the PO documents (Puja 07-12-2026, Lanarsy order 2: 20 drawing nos. "in master, sheet awaited"
-- while the sheets were in one combined PDF). Data only, no schema change; additive and idempotent. The title-block
-- readings are stored in drawing_ai_extracts under the key "title1:<sha256>" (existing table).

-- 1. AI guard allow-list: the lite-model title-block reading (else every call is flagged as an anomaly).
UPDATE ai_guard_settings SET value = value || ',drawing_title_read'
WHERE key = 'ai_allowed_purposes' AND value NOT LIKE '%drawing_title_read%';

-- 2. AI readings per run (0 = file-name rule only).
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('APPROVED_DWG_AI_MAX', '20', 'Approved sheets in PO documents: AI title-block readings per run (each file is read once; 0 = file-name rule only)', 'Drawings', FALSE)
ON CONFLICT (key) DO NOTHING;

-- 3. Daily job.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('approved-drawing-link', 'Approved sheets from PO documents (daily 07:30)', 'SCHEDULED', '30 7 * * *', TRUE,
   'Live orders whose BOM drawing nos. have no approved sheet: PO drawing files are matched by file name (master + the order''s BOM drawing nos.), then each still-unmatched file is read once by AI (title block per page, cached by file hash, APPROVED_DWG_AI_MAX per run). Exact drawing no. only; a combined PDF is split per drawing. AI links are in Puja''s AI review (not OK = undone). Logged in edit_logs.',
   'App only', 234)
ON CONFLICT (job_key) DO NOTHING;
