-- Stock first (Puja 10-12-2026: "Mapping of order to stock and uncut production plan also to be removed if stock
-- available"). Additive / idempotent: one setting + one daily job. No new table – the per-allocation marker is an
-- edit_logs row (field plan_reduced / plan_reduce_failed / plan_reduce_undone).

-- 1. From this date the daily job reduces the uncut plan of approvals the approval hook missed (older approvals:
--    Admin › Maintenance STOCK_FIRST_1012, dry run first).
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('STOCK_FIRST_FROM', '2026-12-10', 'Stock first: the daily job stock-first-plan reduces the uncut plan (cutting jobs, cards, Draft indent) of stock allocations / stock assigns approved on or after this date (older ones: Admin › Maintenance STOCK_FIRST_1012, dry run first)', 'Production', FALSE)
ON CONFLICT (key) DO NOTHING;

-- 2. Daily safety net (never raises a request).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('stock-first-plan', 'Stock first – uncut plan of approved stock reduced (daily 06:40)', 'SCHEDULED', '40 6 * * *', TRUE,
   'Stock allocations / stock assigns approved since exec_settings STOCK_FIRST_FROM whose uncut plan was not reduced on approval (failed / missed): cutting job lines, open card lines and Draft indent lines come down by the pieces (never below cut; issued indent = excess listed for Puja / Purchase), edit_logs. Never raises or approves a request.',
   'App only', 238)
ON CONFLICT (job_key) DO NOTHING;
