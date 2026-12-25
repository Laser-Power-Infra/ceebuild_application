-- Puja 25-12-2026: BOM check auto fix (src/modules/bomCheck/server/autoFix.ts) – daily backlog run.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('bom-check-autofix', 'BOM check auto fix (daily 07:20)', 'SCHEDULED', '20 7 * * *', TRUE,
   'BOM checks not passed: finish read from the enquiry wording, missing BOM from an earlier BOM of the same item or made on the IS basis (count per set, item-wise remarks), then the check runs again; what needs the party / a person becomes a task in My tasks. Each run tried once.',
   'App only', 236)
ON CONFLICT (job_key) DO NOTHING;
