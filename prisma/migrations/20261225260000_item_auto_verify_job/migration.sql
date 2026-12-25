INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('item-auto-verify', 'Item master "To verify" – double validation (daily 06:20)', 'SCHEDULED', '20 6 * * *', TRUE,
   'Items supplied before are confirmed when the standard weight and the earlier supply agree (2 %); orders whose indent stopped on them continue.', 'App', 238)
ON CONFLICT (job_key) DO NOTHING;
