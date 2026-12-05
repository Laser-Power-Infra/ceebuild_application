-- Indent auto-approve (Puja 05-12-2026, automation item 1). Additive only.
-- 1) Tolerance in the Costing Master (BOM_CHECK AUTO_APPROVE_WT_PCT = 3 %), editable there with a new effective date.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, created_by_name)
SELECT 'BOM_CHECK', 'AUTO_APPROVE_WT_PCT', 3, '%', DATE '2026-12-05', 'Puja Agarwal 05-12-2026 (indent auto-approve ±3 % of standard weight)', 'migration'
WHERE NOT EXISTS (SELECT 1 FROM cost_rates WHERE kind = 'BOM_CHECK' AND subject = 'AUTO_APPROVE_WT_PCT');

-- 2) Scheduler job: run the rules on every draft indent every hour (also runs right after an indent is generated).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('indent-auto-approve', 'Indent auto-approve', 'SCHEDULED', '15 * * * *', TRUE,
   'Accepts part-list lines of draft indents that pass every rule: drawing match (no flag, approved drawing on the line), weight within ± BOM_CHECK AUTO_APPROVE_WT_PCT of the locked standard kg/m x length x qty, mark once on the BOM, client PO on the order. Others stay with Satya with the reasons.',
   'App only', 180)
ON CONFLICT (job_key) DO NOTHING;
