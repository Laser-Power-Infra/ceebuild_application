-- Puja 06-12-2026: the server searches and updates by itself (no laptop connection to the DB).
--   po-copy-finder: orders without a PO copy – mailbox search by PO no. / alias, copy attached by rules (no AI).
--   jw-bill-legacy: Job-work Bill Check legacy match re-run (one fit = "Auto - legacy match", rest on the Fix screen).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('po-copy-finder', 'PO copy finder (daily 07:15)', 'SCHEDULED', '15 7 * * *', TRUE,
   'Orders without a PO copy: searches the mailbox (info@) by the PO no. / Tally order ref and attaches the copy whose file name carries the PO no. (not IC / invoice / DI / MC), else the PO mail with one PDF. Logged in edit_logs.',
   'App only', 232),
  ('jw-bill-legacy', 'Job-work bill legacy match (daily 07:45)', 'SCHEDULED', '45 7 * * *', TRUE,
   'Tally T06 bills without an app challan: receipts from the gate sheet / server / Tally of the same party, bill date - JW_LEGACY_WINDOW_DAYS, weight within JOB_BILL_QTY_TOL_PCT; one fit = auto-link, the rest on the Accounts Fix screen.',
   'App only', 233)
ON CONFLICT (job_key) DO NOTHING;
